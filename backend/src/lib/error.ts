// review:unreviewed

import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { appConfig, MissingAncestorError, type Severity } from 'shared';
import { withoutFailedQuery } from 'shared/telemetry/failed-query';
import { redactUrl } from 'shared/telemetry/redact-url';
import { activeSpanIsSampled } from 'shared/telemetry/tracing';
import type { Env } from '#/core/context';
import { AppError, type AppErrorStatus, type ErrorKey, errorTitle } from '#/core/error';
import { checksAuthoringRules, clientPath, undocumentedErrorStatus } from '#/core/openapi-validation';
import { isDatabaseUnavailable } from '#/db/driver-client';
import { keepOrganizationAdminConstraint } from '#/db/membership-rules';
import { TenantConnectionsBusyError } from '#/db/tenant-connections';
import { env } from '#/env';
import { recordDenial } from '#/modules/activities/record-security-event';
import { ltiClientIdIndex } from '#/modules/connections/connections-db';
import { organizationSlugKey } from '#/modules/organization/organization-db';
import { problemJsonType } from '#/schemas/error-response-schemas';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** A 5xx's own message (SQL, parameters, internals) reaches a client only where that client is the developer. */
const exposesServerMessages = () => appConfig.mode === 'development' || appConfig.mode === 'test';
const severitiesRequiringDetails = new Set(['warn', 'error', 'fatal']);

const pgErrorMap: Record<string, { status: AppErrorStatus; type: ErrorKey; message: string }> = {
  // Foreign key violations
  '23503': { status: 400, type: 'invalid_request', message: 'Referenced resource does not exist' },
  // Unique constraint violations
  '23505': { status: 409, type: 'resource_already_exists', message: 'Resource already exists' },
  // Not null violations
  '23502': { status: 400, type: 'invalid_request', message: 'Required field is missing' },
  // Check constraint violations
  '23514': { status: 400, type: 'invalid_request', message: 'Value violates constraint' },
  // Invalid text representation: a value that cannot be read as its column type
  '22P02': { status: 400, type: 'invalid_request', message: 'Malformed identifier or value' },
  // Character not in repertoire: a NUL character, which no text value holds
  '22021': { status: 400, type: 'invalid_request', message: 'Malformed identifier or value' },
  // Untranslatable character: a NUL character inside a JSON value
  '22P05': { status: 400, type: 'invalid_request', message: 'Malformed identifier or value' },
  // String data right truncation: a value derived from a bounded request field, e.g. a summary, outgrew its column
  '22001': { status: 413, type: 'body_too_large', message: 'A value derived from the request is too long to store' },
  // RLS policy violations (insufficient_privilege)
  '42501': { status: 403, type: 'forbidden', message: 'Access denied by security policy' },
  // Serialization failure (concurrent update)
  '40001': { status: 409, type: 'write_conflict', message: 'Concurrent update conflict, please retry' },
  // Deadlock detected
  '40P01': { status: 409, type: 'write_conflict', message: 'Operation conflict, please retry' },
};

/** Named database constraints whose rejection is user-actionable, mapped before the generic code map. */
const pgConstraintMap: Record<string, { status: AppErrorStatus; type: ErrorKey; message: string }> = {
  [keepOrganizationAdminConstraint]: { status: 409, type: 'last_admin', message: 'An organization keeps at least one admin' },
  // Another tenant's connection may hold the pair: the rejection omits any connection identifier.
  [ltiClientIdIndex]: { status: 409, type: 'lti_client_id_taken', message: 'The platform gave a client id another connection holds' },
  // Two creates or renames that both passed the slug check: the second one hits the key.
  [organizationSlugKey]: { status: 409, type: 'slug_exists', message: 'Another organization holds the slug' },
};

/** The error type mapped to a database error's named constraint; undefined for any other error. */
export const constraintErrorType = (err: unknown): ErrorKey | undefined => {
  const constraint = extractPgError(err)?.constraint;
  return constraint ? pgConstraintMap[constraint]?.type : undefined;
};

interface PgErrorInfo {
  code: string;
  detail?: string;
  constraint?: string;
}

const hasPgCode = (value: unknown): value is PgErrorInfo =>
  typeof value === 'object' && value !== null && 'code' in value && typeof value.code === 'string';

/** Reads PG error info off the error or its `.cause`, where Drizzle stores the original PG error. */
export function extractPgError(err: unknown): PgErrorInfo | null {
  if (err instanceof Error && hasPgCode(err)) return err;
  const cause = err instanceof Error ? err.cause : undefined;
  if (hasPgCode(cause)) return cause;
  return null;
}

/** Retry delay (seconds) when the database is unavailable or a tenant exhausts its pool share. */
const unavailableRetryAfter = 1;

/** A Hono `HTTPException` carries no error key: its status picks one. */
const httpExceptionType = (status: number): ErrorKey => (status >= 500 ? 'server_error' : status === 403 ? 'forbidden' : 'invalid_request');

/** What a client may see of a thrown value; its detail carries server internals only with `exposeServerMessage`. */
interface ClientError {
  type: ErrorKey;
  title: string;
  status: ContentfulStatusCode;
  detail: string;
  severity: Severity;
  entityType?: AppError['entityType'];
  /** Extension members, each a top-level member of the body. */
  meta?: AppError['meta'];
  /** Set by `AppError` with `willRedirect`: respond with a redirect to the error page in every mode. */
  willRedirect: boolean;
}

const jsonClientError = (type: ErrorKey, status: ContentfulStatusCode, detail: string, severity: Severity): ClientError => ({
  type,
  title: errorTitle(type, status),
  status,
  detail,
  severity,
  willRedirect: false,
});

/** Request facts for the error's log line, such as `path`, `userId` or an MCP `tool`; unset ones are left out. */
type ErrorLogFields = Record<string, string | undefined>;

interface ToClientErrorOpts {
  /** Keep a 5xx error's own message as its detail; defaults to true in development and test only. */
  exposeServerMessage?: boolean;
  /** Whether the caller's sampled span records the exception of a crash (`isCrash`); defaults to false. */
  spanRecordsCrash?: boolean;
}

/** Whether a response is a crash: 500 or above, and no `AppError` typed it other than `server_error`. */
const isCrash = (err: unknown, status: number, type: ErrorKey) => status >= 500 && !(err instanceof AppError && type !== 'server_error');

const missingAncestorError = (err: MissingAncestorError) =>
  new AppError(400, 'missing_ancestor', 'error', {
    entityType: err.entityType,
    meta: { missingChannel: err.missingChannel, missingKey: err.missingKey },
  });

/**
 * Maps any thrown value to the error a client may see, and logs it once.
 * A 5xx message reaches the client only with `exposeServerMessage`; a failed query's SQL and values are never logged.
 */
export function toClientError(
  thrown: unknown,
  logFields: ErrorLogFields = {},
  { exposeServerMessage = exposesServerMessages(), spanRecordsCrash = false }: ToClientErrorOpts = {},
): ClientError {
  const err = thrown instanceof MissingAncestorError ? missingAncestorError(thrown) : thrown;
  const fields = Object.fromEntries(Object.entries(logFields).filter(([, value]) => value !== undefined));
  const hideIfServerError = (status: number, message: string) => (status >= 500 && !exposeServerMessage ? 'Internal server error' : message);
  // A monitor counts a crash from the span that records it and skips a log line with this mark.
  const onSpan = (status: number, type: ErrorKey) => (spanRecordsCrash && isCrash(err, status, type) ? { spanHoldsException: true as const } : {});

  // An `AppError` or an `HTTPException` keeps the status it chose, even when an unavailable database caused it.
  if (!(err instanceof AppError) && !(err instanceof HTTPException) && isDatabaseUnavailable(err)) {
    log.error('Database unavailable', { err, ...fields, ...onSpan(503, 'service_unavailable') });
    return {
      ...jsonClientError('service_unavailable', 503, 'Service temporarily unavailable, please retry', 'error'),
      meta: { retryAfter: unavailableRetryAfter },
    };
  }

  // Same 503 response as a full pool, scoped to the tenant that exhausted its pool share.
  if (err instanceof TenantConnectionsBusyError) {
    log.warn('Tenant at its part of the database connections', { err, ...fields });
    return {
      ...jsonClientError('service_unavailable', 503, 'Service temporarily unavailable, please retry', 'warn'),
      meta: { retryAfter: unavailableRetryAfter },
    };
  }

  if (err instanceof HTTPException) {
    log.warn(`HTTPException ${err.status}`, { err, ...fields });
    const detail = hideIfServerError(err.status, err.message || 'Request rejected');
    return jsonClientError(httpExceptionType(err.status), err.status, detail, 'warn');
  }

  const isAppError = err instanceof AppError;
  const pgError = !isAppError ? extractPgError(err) : null;
  const pgMappedError = pgError ? ((pgError.constraint ? pgConstraintMap[pgError.constraint] : undefined) ?? pgErrorMap[pgError.code]) : undefined;

  const severity = isAppError ? err.severity : pgMappedError ? 'warn' : 'error';
  const type = isAppError ? err.type : (pgMappedError?.type ?? 'server_error');
  const status = isAppError ? err.status : (pgMappedError?.status ?? 500);
  const name = (err instanceof Error && err.name) || 'ApiError';
  const entityType = isAppError ? err.entityType : undefined;
  const meta = isAppError ? err.meta : undefined;
  const message = pgMappedError?.message ?? (err instanceof Error ? err.message : String(err));

  // The type joins the message to let log deduplication tell `AppError` types apart.
  log[severity](
    `${name}: ${type}`,
    severitiesRequiringDetails.has(severity)
      ? {
          err,
          status,
          type,
          entityType,
          ...fields,
          // The code and constraint only: a database error's detail quotes the row's values.
          ...(pgError && { pgCode: pgError.code, pgConstraint: pgError.constraint }),
          ...(meta && { meta }),
          ...onSpan(status, type),
        }
      : undefined,
  );

  return {
    ...jsonClientError(type, status, hideIfServerError(status, message), severity),
    entityType,
    meta,
    willRedirect: isAppError && err.willRedirect,
  };
}

/**
 * A reason a request span records: a lower snake case word, which no UUID, address or free text is. A call site never
 * puts an id in `meta.reason`.
 */
const rejectionReasonPattern = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Why a request was rejected, for its span: the `rejectionReason` of the rejecting code's `AppError`, else the error's
 * `meta.reason`, else for a `forbidden` its subject: `tenant`, `people` for a user, `row` for another entity.
 * @returns Undefined where no reason is a lower snake case word of at most 64 characters and no subject applies.
 */
const rejectionReasonOf = (named: string | undefined, { type, entityType, meta }: ClientError): string | undefined => {
  const reason = [named, meta?.reason].find((value): value is string => typeof value === 'string' && rejectionReasonPattern.test(value));
  if (reason || type !== 'forbidden') return reason;
  if (meta?.resource === 'tenant') return 'tenant';
  if (entityType) return entityType === 'user' ? 'people' : 'row';
  return undefined;
};

/** Global error handler for Hono API routes. */
export const appErrorHandler: ErrorHandler<Env> = (err, ctx) => {
  // Redact secret path segments before logging or responding: Pino key redaction cannot inspect `path`.
  const safePath = redactUrl(clientPath(ctx.req.path));
  const answered = toClientError(
    err,
    { path: safePath, method: ctx.req.method, userId: ctx.get('user')?.id, organizationId: ctx.get('organization')?.id },
    { spanRecordsCrash: activeSpanIsSampled() },
  );

  // Undocumented error statuses fail in tests (500 with fix hint) and warn in development.
  const undocumented = checksAuthoringRules ? undocumentedErrorStatus(ctx.var.operationId, answered.status, answered.type) : undefined;
  const undocumentedInTest = undocumented && appConfig.mode === 'test';
  if (undocumentedInTest) console.error(undocumented);
  else if (undocumented) log.warn(undocumented);
  const clientError = undocumentedInTest ? { ...answered, ...jsonClientError('server_error', 500, undocumented, 'error') } : answered;

  // Rate limiters read this status because redirects below return 302 for any error.
  ctx.set('errorStatus', clientError.status);
  // A 4xx or a 5xx the code typed is a rejection, set on the context for the request span to read once the chain returns.
  const rejected = !isCrash(err, clientError.status, clientError.type);
  if (rejected) {
    const reason = rejectionReasonOf(err instanceof AppError ? err.rejectionReason : undefined, clientError);
    ctx.set('rejection', { type: clientError.type, status: clientError.status, ...(reason && { reason }) });
  }
  // Only a 403 is recorded here: rate limiters record a 401, and a 404 hides whether its subject exists.
  if (clientError.status === 403) recordDenial(ctx, clientError.type);

  // Only a crash is recorded on the request span: by the OpenTelemetry convention a 4xx records no exception, and a typed 5xx crashed nothing.
  const traced = withoutFailedQuery(err);
  ctx.error = !rejected && traced instanceof Error ? traced : undefined;

  // A 429 or 503 that states its wait sends the `Retry-After` its response documents, a redirect included.
  const retryAfter = clientError.status === 429 || clientError.status === 503 ? clientError.meta?.retryAfter : undefined;
  if (typeof retryAfter === 'number') ctx.header('Retry-After', String(retryAfter));

  // Navigation rejections redirect to the error page; tests read JSON unless `willRedirect` is set.
  if (clientError.willRedirect || (ctx.var.errorPagePath !== undefined && appConfig.mode !== 'test')) {
    const redirectUrl = new URL(ctx.var.errorPagePath || '/error', appConfig.frontendUrl);
    redirectUrl.searchParams.set('error', clientError.type);
    redirectUrl.searchParams.set('severity', clientError.severity);
    if (clientError.meta?.tokenId) redirectUrl.searchParams.set('tokenId', clientError.meta.tokenId);
    return ctx.redirect(redirectUrl, 302);
  }

  const { willRedirect: _willRedirect, meta, type, title, status, detail, ...rejection } = clientError;
  const problem = {
    type,
    title,
    status,
    detail,
    instance: ctx.get('requestId'),
    ...rejection,
    version: env.RELEASE_SHA,
    path: safePath,
    method: ctx.req.method,
    timestamp: getIsoDate(),
  };
  // Problem Details (RFC 9457): the fixed members lead, and a `meta` entry never replaces one of them.
  return ctx.json({ ...problem, ...meta, ...problem }, status, { 'Content-Type': problemJsonType });
};
