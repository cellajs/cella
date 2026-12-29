// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { ErrorKey } from '#/core/app-error';
import { env } from '#/env';

/** Enables runtime response authoring checks (always on in test, on in dev unless `SKIP_AUTHORING_CHECKS` is set); load-time checks always run. */
export const checksAuthoringRules = appConfig.mode === 'test' || (appConfig.mode === 'development' && !env.SKIP_AUTHORING_CHECKS);

/** Per `operationId`, the error statuses its route documents. */
const documentedErrorStatuses = new Map<string, ReadonlySet<number>>();

export function noteDocumentedErrors(operationId: string, statuses: number[]) {
  documentedErrorStatuses.set(operationId, new Set(statuses));
}

/**
 * Returns a fix hint for an undocumented error status returned by a `createXRoute` route.
 * @returns Undefined when documented, or for undeclared 5xx and `write_conflict` statuses.
 */
export function undocumentedErrorStatus(operationId: string | undefined, status: number, type: ErrorKey): string | undefined {
  if (!operationId || status >= 500 || type === 'write_conflict') return undefined;
  const documented = documentedErrorStatuses.get(operationId);
  if (!documented || documented.has(status)) return undefined;
  return `${operationId} returned ${status}, which its route does not document: spread errors(${status}) into its responses, or let the guard, limiter or lock that rejects with it declare it in errors.`;
}

type ResponseDocs = Record<string, { content?: Record<string, { schema?: unknown } | undefined> } | object>;

/** Per `operationId`, declared schemas for 2xx JSON responses. */
const responseSchemas = new Map<string, Map<number, z.core.$ZodType>>();

export function noteResponseSchemas(operationId: string, responses: ResponseDocs) {
  if (!checksAuthoringRules) return;
  const schemas = new Map<number, z.core.$ZodType>();
  for (const [status, response] of Object.entries(responses)) {
    const schema = 'content' in response ? response.content?.['application/json']?.schema : undefined;
    if (Number(status) < 300 && schema instanceof z.ZodType) schemas.set(Number(status), schema);
  }
  responseSchemas.set(operationId, schemas);
}

/**
 * Returns an error message listing members in a 2xx JSON response missing from its schema (e.g. leaked secret columns).
 * @returns Undefined when all members are declared or the status has no JSON schema.
 */
export function undeclaredResponseMembers(operationId: string, status: number, body: unknown): string | undefined {
  const schema = responseSchemas.get(operationId)?.get(status);
  const members = [...new Set(schema ? undeclaredMembers(schema, body, 'body') : [])];
  if (!members.length) return undefined;
  return `${operationId} returned ${status} with ${members.slice(0, 5).join(', ')}, which its response schema does not declare: select the served columns (servedColumns, servedRow), or declare the field.`;
}

/** Paths from `at` for members of `value` not declared in `schema`. */
function undeclaredMembers(schema: z.core.$ZodType, value: unknown, at: string): string[] {
  if (schema instanceof z.ZodObject) {
    if (!isRecord(value)) return [];
    const { shape } = schema;
    const { catchall } = schema._zod.def;
    const open = catchall instanceof z.ZodNever ? undefined : catchall;
    return Object.entries(value).flatMap(([key, member]) => {
      const declared = Object.hasOwn(shape, key) ? shape[key] : open;
      return declared ? undeclaredMembers(declared, member, `${at}.${key}`) : [`${at}.${key}`];
    });
  }
  if (schema instanceof z.ZodArray) return Array.isArray(value) ? value.flatMap((item) => undeclaredMembers(schema.element, item, `${at}[]`)) : [];
  if (schema instanceof z.ZodRecord) {
    return isRecord(value) ? Object.entries(value).flatMap(([key, member]) => undeclaredMembers(schema.valueType, member, `${at}.${key}`)) : [];
  }
  if (schema instanceof z.ZodUnion) {
    const parsing = schema.options.filter((option) => z.safeParse(option, value).success);
    const judged = (parsing.length ? parsing : schema.options).map((option) => undeclaredMembers(option, value, at));
    return judged.reduce((fewest, members) => (members.length < fewest.length ? members : fewest));
  }
  if (schema instanceof z.ZodLazy) return undeclaredMembers(schema._zod.def.getter(), value, at);
  if (schema instanceof z.ZodPipe) return undeclaredMembers(schema._zod.def.in, value, at);
  // Optional, nullable, default, readonly and the other wrappers hold one schema.
  const { innerType } = schema._zod.def as { innerType?: z.core.$ZodType };
  return innerType ? undeclaredMembers(innerType, value, at) : [];
}
