// review:unreviewed

import { STATUS_CODES } from 'node:http';
import type { z } from '@hono/zod-openapi';
import { i18n } from '#/lib/i18n';
import type { apiErrorSchema, errorMemberValueSchema, ProblemMember } from '#/schemas/api-error-schemas';
import type { ErrorCode } from '#/schemas/error-response-schemas';
import type enErrorApp from '../../../shared/locales/en/error.app.json';
import type enError from '../../../shared/locales/en/error.json';

type ApiErrorBody = z.infer<typeof apiErrorSchema>;
/** A documented error code, 410 for the Yjs relay's internal route when the entity is gone, or a server error. */
export type AppErrorStatus = ErrorCode | 410 | 500 | 503;
/** Extension members of the error body, each written at its top level. */
type ErrorMeta = Record<string, z.infer<typeof errorMemberValueSchema>> &
  Partial<Record<ProblemMember, never>> & {
    /** Non-secret token id passed to the error page on redirect. */
    tokenId?: string;
  };
/** A key of `error.json`: an error type the template throws. */
export type TemplateErrorKey = Exclude<keyof typeof enError, `${string}.text`>;
/** An error type: a key of `error.json`, or of `error.app.json` for a type the app adds. */
export type ErrorKey = TemplateErrorKey | Exclude<keyof typeof enErrorApp, `${string}.text`>;

/**
 * Constant per-type `title` for an error body (safe to log).
 * @returns HTTP reason phrase of `status` when the error type has no text.
 */
export const errorTitle = (type: ErrorKey, status: number): string => i18n.t(type, { ns: 'error', defaultValue: STATUS_CODES[status] ?? 'Error' });

const resourceLabel = (entityType: string) => i18n.t(entityType, { ns: 'c', defaultValue: entityType });

/**
 * Entity-scoped error title and text from the `resource_` key, matching the frontend.
 * @returns Null without an entity type or matching key; `text` is null when the key has no `.text`.
 */
export const resourceErrorTexts = (type: ErrorKey, entityType?: string) => {
  const key = `resource_${type}`;
  if (!entityType || !i18n.exists(key, { ns: 'error' })) return null;
  const options = { ns: 'error' as const, resource: resourceLabel(entityType), defaultValue: '' };
  return { title: i18n.t(key, options), text: i18n.t(`${key}.text`, options) || null };
};

interface AppErrorOpts {
  entityType?: ApiErrorBody['entityType'];
  meta?: ErrorMeta;
  originalError?: Error;
  /** Redirect to the error page in every mode, tests included; a 302 route redirects outside tests on its own. */
  willRedirect?: boolean;
  /** The body's `detail`, in place of the type's text; on a 5xx it reaches a client only in development and test. */
  message?: ApiErrorBody['detail'];
  /** Why the code rejected the request, a lower snake case word for the request span: a client never reads it. */
  rejectionReason?: string;
}

/** A structured API error; `name` is the type's title and `message` the detail. */
export class AppError extends Error {
  override name: Error['name'];
  status: AppErrorStatus;
  type: ErrorKey;
  severity: ApiErrorBody['severity'];
  willRedirect: boolean;
  entityType?: ApiErrorBody['entityType'];
  meta?: ErrorMeta;
  rejectionReason?: string;

  constructor(status: AppErrorStatus, type: ErrorKey, severity: ApiErrorBody['severity'], opts?: AppErrorOpts) {
    const title = errorTitle(type, status);
    // Without an entity type the slot reads empty, never as its braces, matching the frontend.
    const resource = opts?.entityType ? resourceLabel(opts.entityType) : '';
    // Passed to `super`, the cause stays non-enumerable: a log line never copies a library's plain-object cause.
    super(opts?.message ?? i18n.t(`${type}.text`, { ns: 'error', defaultValue: title, resource }), { cause: opts?.originalError?.cause });

    this.name = title;
    this.status = status;
    this.type = type;
    this.entityType = opts?.entityType;
    this.severity = severity;
    this.willRedirect = opts?.willRedirect ?? false;
    this.meta = opts?.meta;
    this.rejectionReason = opts?.rejectionReason;
    this.stack = opts?.originalError?.stack ?? this.stack;
  }
}
