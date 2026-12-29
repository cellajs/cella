// review:unreviewed

import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '@hono/zod-openapi';
import { requestIdHeader } from 'shared/api-constants';
import { schemaTags } from '#/core/schema-tags';
import { mockApiError } from '#/schemas/api-error-mocks';
import { apiErrorSchema } from '#/schemas/api-error-schemas';

/** The media type of every error body (RFC 9457), in the document and on the wire. */
export const problemJsonType = 'application/problem+json';

interface HeaderDoc {
  description: string;
  schema: { type: 'string' } | { type: 'integer'; minimum: number };
}

const requestIdHeaderDoc = {
  [requestIdHeader]: {
    description: 'Request ID matching the `instance` field in the error body. Include this value when reporting an error.',
    schema: { type: 'string' },
  },
} satisfies Record<string, HeaderDoc>;

const challengeHeader = {
  'WWW-Authenticate': {
    description:
      'Sent on endpoints accepting an API key or access token when no session cookie is present. Contains a `Bearer` challenge specifying the protected resource metadata URL (RFC 9728), plus `error="invalid_token"` and a reason when credentials are rejected.',
    schema: { type: 'string' },
  },
} satisfies Record<string, HeaderDoc>;

const scopeChallengeHeader = {
  'WWW-Authenticate': {
    description:
      'Sent when an access token lacks a scope the operation requires. Contains a `Bearer` challenge with `error="insufficient_scope"` and the required `scope` (RFC 6750), which a client uses to request a token with more scopes.',
    schema: { type: 'string' },
  },
} satisfies Record<string, HeaderDoc>;

const retryAfterHeader = {
  'Retry-After': { description: 'Minimum number of seconds to wait before retrying (at least 1).', schema: { type: 'integer', minimum: 1 } },
} satisfies Record<string, HeaderDoc>;

/** Headers added on a rate-limit rejection, following the IETF RateLimit header draft. */
const rejectedBudgetHeaders = {
  'RateLimit-Policy': {
    description: 'Rate limiter that rejected the request, including its key, quota, and window in seconds (for example, `"read";q=1000;w=300`).',
    schema: { type: 'string' },
  },
  RateLimit: {
    description: 'Remaining rate-limit quota and reset delay in seconds `t` (for example, `"read";r=0;t=42`).',
    schema: { type: 'string' },
  },
} satisfies Record<string, HeaderDoc>;

/** One entry per error status a route declares; its `headers` come on top of `X-Request-Id`. */
const errorResponseOptions = [
  {
    code: 400,
    name: 'BadRequestError',
    description: 'Bad request',
    schemaDescription: 'The request is malformed or fails validation. Check `type` for the specific error code, such as `invalid_request`.',
  },
  {
    code: 401,
    name: 'UnauthorizedError',
    description: 'Unauthorized',
    schemaDescription: 'Authentication is missing, invalid, or expired. Sign in again or provide a valid API key or access token.',
    headers: challengeHeader,
  },
  {
    code: 403,
    name: 'ForbiddenError',
    description: 'Forbidden',
    schemaDescription:
      'The caller is authenticated but not authorized for this action, either due to insufficient permissions or a missing step-up check. Check `type` for the specific reason, such as `step_up_required`.',
    headers: scopeChallengeHeader,
  },
  {
    code: 404,
    name: 'NotFoundError',
    description: 'Not found',
    schemaDescription:
      'The requested resource does not exist or is not readable by the caller. Both cases return the same 404 response to avoid disclosing whether an ID exists.',
  },
  {
    code: 409,
    name: 'ConflictError',
    description: 'Conflict',
    schemaDescription:
      'The request conflicts with the current state (such as `user_mismatch` or a concurrent creation); reload the resource before retrying. Any write may also return `write_conflict` when a concurrent transaction commits first, which can be retried as is.',
  },
  {
    code: 412,
    name: 'PreconditionFailedError',
    description: 'Precondition failed',
    schemaDescription:
      'The resource changed since it was last fetched because its `ETag` does not satisfy `If-Match` or matches `If-None-Match`. Fetch the latest resource and `ETag`, reapply the change, and retry.',
  },
  {
    code: 413,
    name: 'PayloadTooLargeError',
    description: 'Payload too large',
    schemaDescription:
      'The request body exceeds the size limit for its content type. JSON payloads, file uploads, and other media types enforce separate limits.',
  },
  {
    code: 415,
    name: 'UnsupportedMediaTypeError',
    description: 'Unsupported media type',
    schemaDescription:
      'The request body is missing a `Content-Type` header or uses a media type not accepted by this operation. Resend the payload with a supported media type such as `application/json`.',
  },
  {
    code: 429,
    name: 'TooManyRequestsError',
    description: 'Too many requests',
    schemaDescription:
      "A rate limit rejected the request. Use the `Retry-After` header or `retryAfter` field to determine when to retry; see the operation's rate limiters for what is counted.",
    headers: { ...retryAfterHeader, ...rejectedBudgetHeaders },
  },
] as const;

/** Any operation can return 503 while the database is unreachable; documented once here and omitted from individual routes. */
const serviceUnavailableOption = {
  code: 503,
  name: 'ServiceUnavailableError',
  description: 'Service unavailable',
  schemaDescription:
    'Returned by any operation when the database is unreachable or times out; omitted from individual route definitions. Use the `Retry-After` header or `retryAfter` field to determine when to retry.',
  headers: retryAfterHeader,
} as const;

type ErrorOption = (typeof errorResponseOptions)[number] | typeof serviceUnavailableOption;

/** The error statuses a route declares; an `AppError` carries one of these, 410 or a server error. */
export type ErrorCode = (typeof errorResponseOptions)[number]['code'];

const errorBodySchema = ({ code, name, schemaDescription }: ErrorOption) =>
  apiErrorSchema
    .extend({ status: z.literal(code) })
    .openapi(name, { description: schemaDescription, example: mockApiError(code), 'x-tags': schemaTags('errors', 'cella') });

/** The Zod-backed response shape `json()` builds, carrying the error body of one status. */
interface ErrorResponse {
  description: string;
  content: { [problemJsonType]: { schema: ReturnType<typeof errorBodySchema> } };
}

/** Each declared error status's response, built once: route `responses` and the registry share one schema instance. */
export const sharedErrorResponses = Object.fromEntries(
  errorResponseOptions.map((option) => [
    option.code,
    { description: option.description, content: { [problemJsonType]: { schema: errorBodySchema(option) } } },
  ]),
) as Record<ErrorCode, ErrorResponse>;

/** Each error response component by name, with the description a folded response must carry. */
export const errorResponseComponents: ReadonlyMap<string, string> = new Map(errorResponseOptions.map(({ name, description }) => [name, description]));

/** Registers each error body under `components/schemas` and its response with headers under `components/responses`. */
export const registerAllErrorResponses = (registry: OpenAPIRegistry) => {
  for (const option of [...errorResponseOptions, serviceUnavailableOption]) {
    registry.register(option.name, option.code === 503 ? errorBodySchema(option) : sharedErrorResponses[option.code].content[problemJsonType].schema);
    registry.registerComponent('responses', option.name, {
      description: option.description,
      headers: { ...requestIdHeaderDoc, ...('headers' in option ? option.headers : {}) },
      content: { [problemJsonType]: { schema: { $ref: `#/components/schemas/${option.name}` } } },
    });
  }
};
