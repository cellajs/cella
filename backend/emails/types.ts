// review:reviewed by:flipvanhaaren (2026-12-13, ef1c51f7)

import type { RequestDetails } from '#/lib/request-details';
import type { ChatText } from './chat-text';
import type { SafeHtmlPolicy } from './components/safe-html';
import type { EmailFrame } from './frame';

/** The fields every recipient has; a template's recipient type adds the values its component shows. */
export interface EmailRecipient {
  email: string;
  lng: string;
}

/** A recipient field beyond the base ones: the mailer sends each as a Brevo param. */
type RecipientKey<TRecipient extends EmailRecipient> = Exclude<keyof TRecipient, keyof EmailRecipient>;

/** The Brevo placeholder for a per-recipient value, which Brevo HTML-escapes unless `htmlParams` declares the key. */
export const brevoPlaceholder = (key: string, htmlParams: Partial<Record<string, SafeHtmlPolicy>> = {}) =>
  htmlParams[key] ? `{{params.${key}|safe}}` : `{{params.${key}}}`;

/** Never write `{{params.<key>}}` by hand: a send's param keys carry a nonce, which this placeholder identifies. */
export type ParamPlaceholder<TRecipient extends EmailRecipient = EmailRecipient> = (key: RecipientKey<TRecipient> | 'email') => string;

/** The placeholder outside a send (previews, tests): `{{params.<key>}}`. */
export const plainParam = (key: string) => brevoPlaceholder(key);

/** A template as the mailer reads it; `TStatic` holds the props shared by all recipients. */
export interface EmailTemplateDef<TStatic, TRecipient extends EmailRecipient = EmailRecipient> {
  /** The preview's slug in kebab case, unique across modules: the path segment of the dev preview route. */
  name: string;
  translate: (lng: string, statics: TStatic, param?: ParamPlaceholder<TRecipient>) => { subject: string } & Record<string, unknown>;
  // biome-ignore lint/style/useConsistentMethodSignatures: the registry holds a template for any props, which the method form's looser parameter check allows
  component(props: Record<string, unknown> & { frame: EmailFrame }): React.ReactElement;
  /** The same message as a chat text, for a template a room can take; `details` is null outside a request. */
  chat?: (lng: string, statics: TStatic, details: RequestDetails | null) => ChatText;
  /** Sample data, type-checked against the template's props. */
  preview: { statics: TStatic; recipient: Record<RecipientKey<TRecipient>, string> };
  /** More sample data by variant name, for each case in which the email reads differently. */
  previewVariants?: Record<string, EmailTemplateDef<TStatic, TRecipient>['preview']>;
  /** Recipient fields that hold HTML, every user-derived fragment escaped: Brevo prints these params unescaped. */
  htmlParams?: Partial<Record<RecipientKey<TRecipient>, SafeHtmlPolicy>>;
  /** Ends the body with the request's country, browser and time: for email about the recipient's own act, and operator email. */
  requestDetails?: true | ((statics: TStatic) => boolean);
  /** Recipient field with the unsubscribe URL, sent as `List-Unsubscribe` (RFC 8058) in one request per recipient. */
  listUnsubscribe?: RecipientKey<TRecipient>;
}

// biome-ignore lint/suspicious/noExplicitAny: a list of templates holds differing static and recipient types
export type AnyEmailTemplateDef = EmailTemplateDef<any, any>;

/** Types `component` to what `translate` returns; curried, since TypeScript infers no type argument once one is given. */
export const defineEmailTemplate =
  <TStatic, TRecipient extends EmailRecipient = EmailRecipient>() =>
  <TTranslated extends { subject: string }>(
    template: Omit<EmailTemplateDef<TStatic, TRecipient>, 'translate' | 'component'> & {
      /** Translates every string up front; text stating a per-recipient value takes its placeholder from `param`. */
      translate: (lng: string, statics: TStatic, param?: ParamPlaceholder<TRecipient>) => TTranslated;
      /** Renders without i18n calls; `subject` goes to the email header alone. */
      component: (props: Omit<TTranslated, 'subject'> & Record<RecipientKey<TRecipient>, string> & { frame: EmailFrame }) => React.ReactElement;
    },
  ): EmailTemplateDef<TStatic, TRecipient> =>
    template;
