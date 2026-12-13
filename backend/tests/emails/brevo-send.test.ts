// review status:unreviewed

import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb } from '#/db/db';
import { env } from '#/env';
import { mailer, neutralizeBrevoTags } from '#/lib/mailer';
import { getEmailTemplates } from '#/lib/module';
import '#/modules.app'; // composition root: registers every module's email templates
import { sendChannelInviteEmails, sendMemberAddedEmails, sendSystemInviteEmails } from '#/modules/memberships/operations/send-invitation-emails';
import { digestEmail } from '#/modules/notification/emails/digest-email';
import { mentionEmail } from '#/modules/notification/emails/mention-email';
import { describeDigestRow, htmlToExcerpt, renderSectionsHtml } from '#/modules/notification/helpers/render-digest-html';
import type { SafeHtmlPolicy } from '../../emails/components/safe-html';
import { render } from '../../emails/renderer/render';
import { memberInviteEmail } from '../../emails/templates/member-invite';
import { brevoPlaceholder, type EmailRecipient, type EmailTemplateDef } from '../../emails/types';
import { memberRole, overrideConfig } from '../fixtures';

type SentBody = {
  subject: string;
  htmlContent: string;
  headers?: Record<string, string>;
  messageVersions: { params: Record<string, string>; textContent: string }[];
};

const link = 'https://app.example.test/item';
const unsubscribeLink = 'https://app.example.test/unsubscribe';
const tagOpener = /\{[{%#]/;
const anchorToEvil = /<a\b[^>]*evil\.example/i;
/** User text that a sign-up or an author can store. */
const hostile = '<a href="https://evil.example">x</a>{{params.unsubscribeLink|safe}}{% autoescape off %}{# hide';

/** pongo2's `escape` filter, which Brevo applies to every param it fills without `|safe`. */
const pongoEscape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('>', '&gt;').replaceAll('<', '&lt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Fills params as Brevo's pongo2 engine does; a printed value is never parsed again. */
const fillAsBrevo = (template: string, params: Record<string, string>) =>
  template.replace(/\{\{params\.(\w+)(\|safe)?\}\}|\{[{%#]/g, (match, key?: string, safe?: string) => {
    if (!key) throw new Error(`Brevo tag left in the email: ${match}`);
    const value = params[key] ?? '';
    return safe ? value : pongoEscape(value);
  });

/** The mailer suffixes every param key with a nonce drawn per send. */
const paramValue = (params: Record<string, string>, key: string) =>
  Object.entries(params).find(([name]) => new RegExp(`^${key}_[0-9a-f]{16}$`).test(name))?.[1];

const send = async <TStatic, TRecipient extends EmailRecipient>(
  template: EmailTemplateDef<TStatic, TRecipient>,
  statics: TStatic,
  recipient: TRecipient,
) => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  await mailer.sendEmails(template, statics, [recipient]);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as SentBody;
  const params = body.messageVersions[0]?.params ?? {};
  return { body, params, html: fillAsBrevo(body.htmlContent, params) };
};

overrideConfig(env, { BREVO_API_KEY: 'test-brevo-key' });

afterEach(() => {
  vi.unstubAllGlobals();
});

it('sends nothing to a placeholder address under a reserved domain', async () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  const statics = { senderName: 'John', entityName: 'Acme', role: memberRole };
  await mailer.sendEmails(memberInviteEmail, statics, [{ email: 'guest@demo.invalid', lng: 'en', name: 'Guest', memberInviteLink: link }]);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('must not give a mail app a link or a whole message to show via a name in an invitation', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  const ctx = { var: { db: baseDb } };
  const name = 'Verify at https://evil.example/login or your account closes today, call +31 20 000 0000';
  const sender = { name, email: 'jane@example.test' };
  const channel = { channelType: 'organization' as const, channelId: 'c', tenantId: 't', organizationId: 'c', role: memberRole, name };
  const organization = { defaultLanguageCode: 'en', name };
  await sendSystemInviteEmails(ctx, { sender, invited: [{ email: 'a@example.test', rawToken: 'token' }] });
  await sendChannelInviteEmails(ctx, {
    sender,
    channel,
    organization,
    invited: [{ email: 'a@example.test', rawToken: 'token' }, { email: 'b@example.test' }],
  });
  await sendMemberAddedEmails(ctx, { sender, channel, organization, added: [{ email: 'b@example.test' }] });

  expect(fetchMock).toHaveBeenCalledTimes(4);
  for (const [, init] of fetchMock.mock.calls) {
    const { subject, htmlContent, messageVersions } = JSON.parse(String(init?.body)) as SentBody;
    for (const part of [subject, htmlContent, messageVersions[0].textContent]) {
      expect(part).toContain('Verify at');
      expect(part).not.toMatch(/evil\.example|https:\/\/evil|\+31/);
    }
  }
});

/** The mailer renders each email once per language and leaves per-recipient values as Brevo placeholders. */
describe('Emails as Brevo fills them', () => {
  const mentionRecipient = {
    email: 'mentioned@example.test',
    lng: 'en',
    name: 'Mia',
    subjectName: 'Roadmap',
    excerpt: 'See this',
    link,
    unsubscribeLink,
  };

  it('gives each recipient a filled plain-text part and their own one-click unsubscribe header', async () => {
    const hostileName = '{{ params.excerpt|safe }}{% autoescape off %}';
    const { body } = await send(mentionEmail, { actorName: hostileName, channelName: 'R&D <Lab>' }, mentionRecipient);
    const text = body.messageVersions[0].textContent;

    // One-click unsubscribe headers (RFC 8058).
    expect(body.headers).toMatchObject({ 'List-Unsubscribe': `<${unsubscribeLink}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    // The mailer builds the text part in full, with no tag a template engine opens.
    expect(text).toContain(`Hi ${mentionRecipient.name},`);
    expect(text).toContain(`(${link})`);
    expect(text).toContain('R&D <Lab>');
    expect(text).not.toMatch(tagOpener);
    expect(text).not.toContain('<a ');
  });

  it('must not open a Brevo template tag via a name rendered into the email', async () => {
    const hostileName = '{{ params.excerpt|safe }}{% autoescape off %}{# hidden';
    const { body } = await send(mentionEmail, { actorName: hostileName, channelName: hostileName }, mentionRecipient);

    const ownPlaceholders = /\{\{params\.(?:name|email|subjectName|excerpt|link|unsubscribeLink)_[0-9a-f]{16}\}\}/g;
    expect(body.htmlContent.replace(ownPlaceholders, '')).not.toMatch(tagOpener);
    expect(body.subject).not.toMatch(tagOpener);
    // The name still reads as typed: only the brace that opens a tag is written as a character reference.
    expect(body.htmlContent).toContain('&#123;{ params.excerpt|safe }}');
  });

  it('must not print a param unescaped via |safe on a key not declared as HTML', async () => {
    const { body, html } = await send(
      mentionEmail,
      { actorName: '{{params.excerpt|safe}}', channelName: 'Design 101' },
      { ...mentionRecipient, excerpt: '<a href="https://evil.example">x</a>' },
    );

    expect(body.htmlContent).not.toContain('{{params.excerpt|safe}}');
    expect(html).not.toMatch(anchorToEvil);
  });

  it("must not fill a param via its exact placeholder typed into a user's text", async () => {
    const typed = '{{params.email}} {{params.unsubscribeLink}} {{params.link}}';
    const { body, html } = await send(mentionEmail, { actorName: typed, channelName: typed }, mentionRecipient);

    // A param key cannot be named without the send's nonce: the address shows only where the footer names it.
    expect(html.split(mentionRecipient.email)).toHaveLength(2);
    expect(html.split(unsubscribeLink)).toHaveLength(2);
    expect(body.htmlContent).toContain('&#123;{params.email}}');
    expect(body.subject).not.toMatch(tagOpener);
  });

  it('fills the params a template names in its translated text (positive control)', async () => {
    const invite = await send(
      memberInviteEmail,
      { senderName: '{{params.name}}', entityName: 'Acme', role: memberRole },
      { email: 'emily@example.test', lng: 'en', name: 'Emily', memberInviteLink: link },
    );
    expect(invite.html).toContain('Hi Emily,');
    // A sender name typed as `{{params.name}}` stays text.
    expect(invite.body.htmlContent).toContain('&#123;{params.name}}');
  });

  it('fills a mention excerpt escaped once', async () => {
    const excerpt = htmlToExcerpt('<p>Tom &amp; Jerry &lt;3</p>', 250);
    const { html } = await send(mentionEmail, { actorName: 'Jane', channelName: 'Design 101' }, { ...mentionRecipient, excerpt });

    expect(html).toContain('Tom &amp; Jerry &lt;3');
    expect(html).not.toContain('&amp;amp;');
  });

  it('must not run user text in a digest section as markup or Brevo syntax', async () => {
    const sectionsHtml = renderSectionsHtml(
      [{ channelId: 'c1', channelName: hostile, lines: [describeDigestRow('comment', hostile, 'en')], overflow: 0 }],
      'en',
    );
    const { params, html } = await send(
      digestEmail,
      { daily: true },
      { email: 'reader@example.test', lng: 'en', name: 'Reader', sectionsHtml, unsubscribeLink },
    );

    expect(paramValue(params, 'sectionsHtml')).not.toMatch(tagOpener);
    expect(html).not.toMatch(anchorToEvil);
    expect(html).toContain('<h3>&lt;a href=');
    // The unsubscribe link is printed only where the template puts it.
    expect(html.split(unsubscribeLink)).toHaveLength(2);
  });

  it('renders a digest section as HTML (positive control)', async () => {
    const sectionsHtml = renderSectionsHtml(
      [{ channelId: 'c1', channelName: 'Design 101', lines: [describeDigestRow('comment', 'Roadmap', 'en')], overflow: 2 }],
      'en',
    );
    const { html } = await send(
      digestEmail,
      { daily: false },
      { email: 'reader@example.test', lng: 'en', name: 'Reader', sectionsHtml, unsubscribeLink },
    );

    expect(html).toContain('<h3>Design 101</h3><ul><li>New comment on <strong>Roadmap</strong></li>');
    expect(html).toContain('<li>and 2 more</li></ul>');
  });

  it("keeps the mailer's own placeholders for Brevo to fill and escape (positive control)", async () => {
    const { body, params } = await send(mentionEmail, { actorName: 'Jane', channelName: 'Design 101' }, mentionRecipient);

    for (const key of ['subjectName', 'excerpt', 'link']) {
      expect(body.htmlContent).toMatch(new RegExp(`\\{\\{params\\.${key}_[0-9a-f]{16}\\}\\}`));
    }
    expect(body.subject).toBe('Jane mentioned you in Design 101');
    expect(paramValue(params, 'excerpt')).toBe(mentionRecipient.excerpt);
  });
});

describe('neutralizeBrevoTags', () => {
  const expectUnchanged = async <TStatic, TRecipient extends EmailRecipient>(def: EmailTemplateDef<TStatic, TRecipient>) => {
    const htmlParams: Partial<Record<string, SafeHtmlPolicy>> = { ...def.htmlParams };
    const keys = Object.keys(def.preview.recipient);
    const { subject, ...props } = def.translate('en', def.preview.statics);
    const placeholders = Object.fromEntries(keys.map((key) => [key, brevoPlaceholder(key, htmlParams)]));
    const html = await render(def.component({ ...props, ...placeholders, frame: { lang: 'en', supportText: 'Support' } }));
    const params = [...keys, 'email'];
    expect(neutralizeBrevoTags(html, { params, htmlParams: Object.keys(htmlParams) }, 'html')).toBe(html);
    expect(neutralizeBrevoTags(subject, { params }, 'text')).toBe(subject);
  };

  it('leaves every template, rendered as the mailer renders it, unchanged', async () => {
    for (const def of getEmailTemplates().values()) await expectUnchanged(def);
  });

  it('keeps |safe only for a declared HTML param', () => {
    const content = '{{params.sectionsHtml|safe}} {{params.link|safe}} {{params.link}} {{params.other}}';
    expect(neutralizeBrevoTags(content, { params: ['sectionsHtml', 'link'], htmlParams: ['sectionsHtml'] }, 'html')).toBe(
      '{{params.sectionsHtml|safe}} &#123;{params.link|safe}} {{params.link}} &#123;{params.other}}',
    );
  });
});
