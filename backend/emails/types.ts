import type { RequestDetails } from '#/lib/request-details';
import type { ChatText } from './chat-text';
import type { SafeHtmlPolicy } from './components/safe-html';
import type { EmailFrame } from './frame';

/** Base fields every email recipient has. */
export type EmailRecipient = { email: string; lng: string };

/** Keys of the per-recipient props a component reads, beyond the base fields. */
export type RecipientKey<TRecipient extends EmailRecipient> = Exclude<keyof TRecipient, keyof EmailRecipient>;

/** Per-recipient display props, which the mailer turns into Brevo `{{params.x}}` placeholders at send time. */
export type RecipientProps<TRecipient extends EmailRecipient> = {
  [K in RecipientKey<TRecipient>]: string;
};

/** Per-recipient HTML the app built, every user-derived fragment escaped: Brevo prints these params unescaped. */
export type HtmlParams<TRecipient extends EmailRecipient = EmailRecipient> = Partial<Record<RecipientKey<TRecipient>, SafeHtmlPolicy>>;

/** The Brevo placeholder for a per-recipient value, which Brevo HTML-escapes unless `htmlParams` declares the key. */
export const brevoPlaceholder = (key: string, htmlParams: Partial<Record<string, SafeHtmlPolicy>> = {}) =>
  htmlParams[key] ? `{{params.${key}|safe}}` : `{{params.${key}}}`;

/** Never write `{{params.<key>}}` by hand: this placeholder names the send's param keys, which carry a nonce. */
export type ParamPlaceholder<TRecipient extends EmailRecipient = EmailRecipient> = (key: RecipientKey<TRecipient> | 'email') => string;

/** The placeholder outside a send (previews, tests): `{{params.<key>}}`. */
export const plainParam = (key: string): string => brevoPlaceholder(key);

/** Sample render data, co-located with the template so it stays type-checked against its props. */
export interface EmailPreviewData<TStatic, TRecipient extends EmailRecipient = EmailRecipient> {
  /** Props shared across all recipients (passed to `translate`). */
  statics: TStatic;
  recipient: RecipientProps<TRecipient>;
}

/**
 * Whether a send inside a request ends the body with the request details (country, browser, time).
 * Only email that reports something done as the recipient (their address, session or link) and operator email declare it.
 */
export type RequestDetailsDeclaration<TStatic> = true | ((statics: TStatic) => boolean);

/**
 * The same message as a chat text, for a template a room can take.
 * @param details - The request the send runs in; null outside a request.
 */
export type ChatRendering<TStatic> = (lng: string, statics: TStatic, details: RequestDetails | null) => ChatText;

/** Props every component receives from the mailer besides `translate`'s output: the frame it forwards to the layout. */
export type FrameProps = { frame: EmailFrame };

/** The mailer's runtime contract; `TStatic` holds the props shared across recipients. */
export interface EmailTemplateDef<TStatic = Record<string, never>, TRecipient extends EmailRecipient = EmailRecipient> {
  /** Translates every string up front; text naming a per-recipient value takes its placeholder from `param`. */
  translate(lng: string, statics: TStatic, param?: ParamPlaceholder<TRecipient>): { subject: string } & Record<string, unknown>;
  /** Renders `translate`'s output and the per-recipient props, without i18n calls. */
  component(props: Record<string, unknown> & FrameProps): React.ReactElement;
  chat?: ChatRendering<TStatic>;
  preview: EmailPreviewData<TStatic, TRecipient>;
  /** More sample data by variant name, for each case in which the email reads differently. */
  previewVariants?: Record<string, EmailPreviewData<TStatic, TRecipient>>;
  htmlParams?: HtmlParams<TRecipient>;
  requestDetails?: RequestDetailsDeclaration<TStatic>;
  /** Recipient field with the unsubscribe URL, sent as `List-Unsubscribe` (RFC 8058) in one request per recipient. */
  listUnsubscribe?: RecipientKey<TRecipient>;
  /** Phantom field carrying the recipient type; not set at runtime. */
  _recipientType?: TRecipient;
}

/** The curried calls bind the static and recipient types before TS infers the translated shape. */
export function defineEmailTemplate<TStatic, TRecipient extends EmailRecipient = EmailRecipient>() {
  return <TTranslated extends { subject: string }>(def: {
    translate(lng: string, statics: TStatic, param?: ParamPlaceholder<TRecipient>): TTranslated;
    /** The mailer sends `subject` as the email header and keeps it from the component. */
    component(props: Omit<TTranslated, 'subject'> & RecipientProps<TRecipient> & FrameProps): React.ReactElement;
    chat?: ChatRendering<TStatic>;
    preview: EmailPreviewData<TStatic, TRecipient>;
    previewVariants?: Record<string, EmailPreviewData<TStatic, TRecipient>>;
    htmlParams?: HtmlParams<TRecipient>;
    requestDetails?: RequestDetailsDeclaration<TStatic>;
    listUnsubscribe?: RecipientKey<TRecipient>;
  }): EmailTemplateDef<TStatic, TRecipient> => {
    return def as EmailTemplateDef<TStatic, TRecipient>;
  };
}
