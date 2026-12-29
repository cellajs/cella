// review:unreviewed

import type { AppErrorStatus, ErrorKey } from '#/core/app-error';
import { keepOrganizationAdminConstraint } from '#/db/membership-rules';
import { ltiClientIdIndex } from '#/modules/connections/connections-db';
import { organizationSlugKey } from '#/modules/organization/organization-db';

/** Client errors by Postgres error code (SQLSTATE); any other code is a server error. */
export const pgErrorMap: Record<string, { status: AppErrorStatus; type: ErrorKey; message: string }> = {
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
export const pgConstraintMap: Record<string, { status: AppErrorStatus; type: ErrorKey; message: string }> = {
  [keepOrganizationAdminConstraint]: { status: 409, type: 'last_admin', message: 'An organization keeps at least one admin' },
  // Another tenant's connection may hold the pair: the rejection omits any connection identifier.
  [ltiClientIdIndex]: { status: 409, type: 'lti_client_id_taken', message: 'The platform gave a client id another connection holds' },
  // Two creates or renames that both passed the slug check: the second one hits the key.
  [organizationSlugKey]: { status: 409, type: 'slug_exists', message: 'Another organization holds the slug' },
};

/** The error type mapped to a database error's named constraint; undefined for any other error. */
export function constraintErrorType(err: unknown): ErrorKey | undefined {
  const constraint = extractPgError(err)?.constraint;
  return constraint ? pgConstraintMap[constraint]?.type : undefined;
}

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
