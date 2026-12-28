// review:unreviewed

import { randomBytes } from 'node:crypto';
import { appConfig } from 'shared';
import { requestIdHeader } from 'shared/api-constants';
import { asRecord } from 'shared/utils/as-record';
import { chunks } from 'shared/utils/chunks';
import { env } from '#/env';
import { currentRequestDetails } from '#/lib/request-details';
import { sendNamedEvent } from '#/lib/send-named-event';
import { ambientRequest, log } from '#/utils/logger';
import { type SafeHtmlPolicy, sanitizeEmailHtml } from '../../emails/components/safe-html';
import { emailFrame } from '../../emails/frame';
import { escapeString } from '../../emails/renderer/escape-string';
import { htmlToText } from '../../emails/renderer/html-to-text';
import { render } from '../../emails/renderer/render';
import { brevoPlaceholder, type EmailRecipient, type EmailTemplateDef } from '../../emails/types';

if (!env.BREVO_API_KEY) log.info('Email sending disabled: BREVO_API_KEY missing');

const maxVersionsPerCall = 99;
// Batches go out this many at a time: a one-click unsubscribe header makes one batch per recipient.
const parallelSends = 8;

const brevoSendUrl = 'https://api.brevo.com/v3/smtp/email';
const brevoTimeoutMs = 60_000;
const brevoMaxRetries = 2;

/** A Brevo tag opener (`{{`, `{%`, `{#`), or a placeholder `{{params.key}}` (groups: the key, a `|safe`). */
const brevoTagOpener = /\{\{params\.([A-Za-z0-9_]+)(\|safe)?\}\}|\{(?=[{%#])/g;

interface BrevoPlaceholders {
  /** Keys every message version carries: `{{params.<key>}}` stays, and Brevo fills it escaped. */
  params: readonly string[];
  /** Declared HTML params: `{{params.<key>|safe}}` stays, and Brevo prints the value as it is. */
  htmlParams?: readonly string[];
}

/**
 * Breaks every Brevo tag opener except the mailer's own placeholders: rendered text must never open a template tag.
 * @param content - Rendered HTML, a plain-text subject line or an HTML param's value.
 * @param format - `html` for the body and HTML params, `text` for the subject line and the plain-text part.
 */
export function neutralizeBrevoTags(content: string, { params, htmlParams = [] }: BrevoPlaceholders, format: 'html' | 'text'): string {
  const brace = format === 'html' ? '&#123;' : '{\u200B';
  return content.replace(brevoTagOpener, (match, key: string | undefined, safe: string | undefined) => {
    const isMailerPlaceholder = key !== undefined && (safe ? htmlParams.includes(key) : params.includes(key));
    return isMailerPlaceholder ? match : `${brace}${match.slice(1)}`;
  });
}

/** Brevo prints an HTML param raw: its value is sanitized by its `SafeHtml` policy and its tag openers are broken. */
function withSafeHtmlParams(params: Record<string, unknown>, htmlParams: Partial<Record<string, SafeHtmlPolicy>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => {
      const policy = htmlParams[key];
      if (!policy) return [key, value];
      return [key, neutralizeBrevoTags(sanitizeEmailHtml(String(value ?? ''), policy), { params: [] }, 'html')];
    }),
  );
}

/** Posts to Brevo's transactional endpoint, retrying 408, 429 and 5xx with backoff (Retry-After wins). */
async function postToBrevo(apiKey: string, body: unknown): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(brevoSendUrl, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(brevoTimeoutMs),
    });
    if (res.ok) return;

    const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= brevoMaxRetries) {
      throw new Error(`Brevo responded ${res.status}: ${await res.text().catch(() => '')}`);
    }
    const retryAfterSeconds = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
    const delayMs = retryAfterSeconds > 0 ? Math.min(retryAfterSeconds * 1000, 60_000) : 1000 * 2 ** attempt;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

/** A recipient's plain-text part, filled the way Brevo fills the HTML, with no placeholder or tag opener left. */
const plainTextPart = (htmlContent: string, params: Record<string, unknown>) => {
  const filled = htmlContent.replace(/\{\{params\.([A-Za-z0-9_]+)(\|safe)?\}\}/g, (_, key: string, safe?: string) => {
    const value = String(params[key] ?? '');
    return safe ? value : escapeString(value);
  });
  return neutralizeBrevoTags(htmlToText(filled), { params: [] }, 'text');
};

const subjectMaxChars = 150;

/** A one-line subject of at most `subjectMaxChars` characters, ending in `…` when cut. */
function sanitizeEmailSubject(value: string): string {
  const subject = value
    .normalize('NFC')
    .replace(/[\r\n]+/g, ' ') // no newlines in headers
    // biome-ignore lint/suspicious/noControlCharactersInRegex: explicit control-char strip is the purpose of this sanitizer.
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return subject.length > subjectMaxChars ? `${subject.slice(0, subjectMaxChars - 1)}…` : subject;
}

interface Batch {
  /** The template's name, which a monitor counts each mail of the batch under. */
  name: string;
  subject: string;
  html: string;
  versions: { to: { email: string }[]; params: Record<string, unknown> }[];
  replyTo: string | undefined;
  /** The template's declared HTML params, keyed like the versions' params. */
  htmlParams: Partial<Record<string, SafeHtmlPolicy>>;
  /** Headers of each message; `X-Request-Id` leads support from "show original" to the request's log lines. */
  headers: Record<string, string>;
}

async function sendBatch({ name, subject, html, versions, replyTo, htmlParams, headers }: Batch): Promise<void> {
  if (!env.BREVO_API_KEY) return;

  const params = Object.keys(versions[0]?.params ?? {});
  const placeholders = { params, htmlParams: Object.keys(htmlParams).filter((key) => htmlParams[key]) };
  const htmlContent = neutralizeBrevoTags(html, placeholders, 'html');
  await postToBrevo(env.BREVO_API_KEY, {
    subject: neutralizeBrevoTags(sanitizeEmailSubject(subject || `${appConfig.name} message`), { params }, 'text'),
    htmlContent,
    sender: { name: appConfig.name, email: appConfig.senderEmail },
    replyTo: { email: replyTo || appConfig.supportEmail },
    ...(Object.keys(headers).length ? { headers } : {}),
    messageVersions: versions.map((version) => {
      const versionParams = withSafeHtmlParams(version.params, htmlParams);
      return { ...version, params: versionParams, textContent: plainTextPart(htmlContent, versionParams) };
    }),
  });
  // One named event per mail Brevo accepted.
  for (const _version of versions) sendNamedEvent('email.sent', { key: 'template', value: name });
}

/** An anonymous account's address ends in `.invalid`, which RFC 2606 reserves for names that resolve nowhere. */
const isUndeliverable = (email: string) => email.toLowerCase().endsWith('.invalid');

/** Sends the app's email through Brevo's transactional API. */
export const mailer = {
  /** False without a Brevo key, which makes every send a no-op. */
  enabled: !!env.BREVO_API_KEY,
  /**
   * Renders once per language group and sends in batches of up to `maxVersionsPerCall` recipients.
   * @throws AggregateError of the failed batches, after every batch was tried.
   */
  async sendEmails<TStatic, TRecipient extends EmailRecipient>(
    template: EmailTemplateDef<TStatic, TRecipient>,
    staticProps: TStatic,
    recipients: TRecipient[],
    replyTo?: string,
  ): Promise<void> {
    // A send to an undeliverable address only bounces
    const deliverable = recipients.filter(({ email }) => !isUndeliverable(email));
    if (!deliverable.length) return;

    const details = template.requestDetails ? await currentRequestDetails() : null;
    const requestId = ambientRequest()?.var.requestId;
    const failures: unknown[] = [];

    for (const [lng, lngRecipients] of Map.groupBy(deliverable, (recipient) => recipient.lng)) {
      // Per-call nonce prevents user text from matching placeholders kept by `neutralizeBrevoTags`.
      const nonce = randomBytes(8).toString('hex');
      const paramKey = (key: string) => `${key}_${nonce}`;
      const htmlParams: Partial<Record<string, SafeHtmlPolicy>> = {};
      for (const [key, policy] of Object.entries<SafeHtmlPolicy | undefined>(template.htmlParams ?? {})) htmlParams[paramKey(key)] = policy;

      const param = (key: string) => brevoPlaceholder(paramKey(key), htmlParams);
      const { subject, ...componentProps } = template.translate(lng, staticProps, (key) => param(String(key)));

      const recipientKeys = Object.keys(lngRecipients[0]).filter((key) => key !== 'email' && key !== 'lng');
      const placeholderProps: Record<string, string> = {};
      for (const key of recipientKeys) placeholderProps[key] = brevoPlaceholder(paramKey(key), htmlParams);

      const frame = emailFrame(template, staticProps, lng, details, param);
      const html = await render(template.component({ ...componentProps, ...placeholderProps, frame }));

      // Brevo accepts headers per request only: a per-recipient unsubscribe header requires one recipient per request.
      const unsubscribeKey = template.listUnsubscribe;
      const batchSize = unsubscribeKey ? 1 : maxVersionsPerCall;
      const sends: (() => Promise<void>)[] = [];

      for (const batch of chunks(lngRecipients, batchSize)) {
        const versions = batch.map((recipient) => {
          const params: Record<string, unknown> = {};
          for (const key of recipientKeys) params[paramKey(key)] = asRecord(recipient)[key];
          // Recipient address referenced by templates via `param('email')`.
          params[paramKey('email')] = recipient.email;
          return { to: [{ email: env.SEND_ALL_TO_EMAIL || recipient.email }], params };
        });

        const unsubscribeUrl = unsubscribeKey ? String(batch[0][unsubscribeKey]) : undefined;
        const headers = {
          ...(requestId ? { [requestIdHeader]: requestId } : {}),
          ...(unsubscribeUrl ? { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}),
        };
        sends.push(() => sendBatch({ name: template.name, subject, html, versions, replyTo, htmlParams, headers }));
      }

      for (const batch of chunks(sends, parallelSends)) {
        const results = await Promise.allSettled(batch.map((send) => send()));
        for (const result of results) if (result.status === 'rejected') failures.push(result.reason);
      }
    }

    if (failures.length) throw new AggregateError(failures, `${failures.length} email batch(es) failed`);
  },
};
