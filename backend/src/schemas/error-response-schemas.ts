import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { mockApiError } from '#/schemas/api-error-mocks';
import { apiErrorSchema } from '#/schemas/api-error-schemas';

/** The media type of every error body (RFC 9457), in the document and on the wire. */
export const problemJsonType = 'application/problem+json';

/** A header an error response component documents. */
type HeaderDoc = { description: string; schema: { type: 'string' } | { type: 'integer'; minimum: number } };

const requestIdHeader = {
  'X-Request-Id': { description: 'The request id, also `instance` in the body; quote it when reporting a failure.', schema: { type: 'string' } },
} satisfies Record<string, HeaderDoc>;

const challengeHeader = {
  'WWW-Authenticate': {
    description:
      'On a route that takes an API key or access token, unless the request carries a session cookie: a `Bearer` challenge naming where the resource publishes its metadata (RFC 9728) and, for a refused key or token, `error="invalid_token"` with the reason.',
    schema: { type: 'string' },
  },
} satisfies Record<string, HeaderDoc>;

const retryAfterHeader = {
  'Retry-After': { description: 'Seconds to wait before trying again, at least 1.', schema: { type: 'integer', minimum: 1 } },
} satisfies Record<string, HeaderDoc>;

/** What a rate limiter's refusal adds, in the fields of the IETF httpapi draft. */
const refusedBudgetHeaders = {
  'RateLimit-Policy': {
    description: 'From a rate limiter: the one that refused, by its key, with its quota and window (`"read";q=1000;w=300`).',
    schema: { type: 'string' },
  },
  RateLimit: {
    description: 'From a rate limiter: nothing left of its budget until the seconds of `t` have passed (`"read";r=0;t=42`).',
    schema: { type: 'string' },
  },
} satisfies Record<string, HeaderDoc>;

/** One entry per documented error status: its response component, its short label, the description of its body schema, and its headers beyond `X-Request-Id`. */
const errorResponseOptions = [
  {
    code: 400,
    name: 'BadRequestError',
    description: 'Bad request',
    schemaDescription: 'The request is malformed or fails validation. `type` names the problem, such as `invalid_request`.',
  },
  {
    code: 401,
    name: 'UnauthorizedError',
    description: 'Unauthorized',
    schemaDescription: 'The request carries no valid session, API key or access token, or it expired. Sign in again, or send a valid key or token.',
    headers: challengeHeader,
  },
  {
    code: 403,
    name: 'ForbiddenError',
    description: 'Forbidden',
    schemaDescription:
      'The caller is known but may not do this: their role denies the action or a recent step-up is required. `type` names the reason, such as `step_up_required`.',
  },
  {
    code: 404,
    name: 'NotFoundError',
    description: 'Not found',
    schemaDescription:
      'The resource does not exist, or the caller may not read it. Both get the same answer, so a response never confirms that an id exists.',
  },
  {
    code: 409,
    name: 'ConflictError',
    description: 'Conflict',
    schemaDescription:
      'The request conflicts with the current state, such as a link that belongs to another account (`user_mismatch`) or a create already in progress. Reload the current state before retrying. Any write can answer `write_conflict` when a concurrent transaction won: retry as is.',
  },
  {
    code: 412,
    name: 'PreconditionFailedError',
    description: 'Precondition failed',
    schemaDescription:
      'The resource changed since the caller read it: its entity tag is not one `If-Match` lists, or is one `If-None-Match` lists. Read it again for its current `ETag`, apply the change to what it now holds, and retry.',
  },
  {
    code: 413,
    name: 'PayloadTooLargeError',
    description: 'Payload too large',
    schemaDescription:
      'The request body is larger than the limit for its content type: a JSON body, a file upload and any other body each have their own.',
  },
  {
    code: 415,
    name: 'UnsupportedMediaTypeError',
    description: 'Unsupported media type',
    schemaDescription:
      "The request body came without a `Content-Type`, or with one the operation does not declare. Send the body as one of the operation's media types, such as `application/json`.",
  },
  {
    code: 429,
    name: 'TooManyRequestsError',
    description: 'Too many requests',
    schemaDescription:
      "A rate limit refused the request. The `Retry-After` header and the `retryAfter` member say when to try again; an operation's rate limiters show what is counted.",
    headers: { ...retryAfterHeader, ...refusedBudgetHeaders },
  },
] as const;

/** The 503 any operation answers while the database cannot be reached: documented once here, and no route declares it. */
const serviceUnavailableOption = {
  code: 503,
  name: 'ServiceUnavailableError',
  description: 'Service unavailable',
  schemaDescription:
    'Any operation answers it while the database cannot be reached or does not answer in time, and none lists it. The `Retry-After` header and the `retryAfter` member say when to try again.',
  headers: retryAfterHeader,
} as const;

type ErrorOption = (typeof errorResponseOptions)[number] | typeof serviceUnavailableOption;

/** The error statuses a route declares; an `AppError` carries one of these, 410 or a server error. */
export type ErrorCode = (typeof errorResponseOptions)[number]['code'];

const errorBodySchema = ({ code, name, schemaDescription }: ErrorOption) =>
  apiErrorSchema
    .extend({ status: z.literal(code) })
    .openapi(name, { description: schemaDescription, example: mockApiError(code), 'x-tags': schemaTags('errors', 'cella') });

/** A Zod-backed response, as `json()` builds one, whose body is the error body of one status. */
type ErrorResponse = { description: string; content: { [problemJsonType]: { schema: ReturnType<typeof errorBodySchema> } } };

/**
 * The shared response of each documented error status, built once so a route's `responses` and the registry hold the
 * same schema instance. A route carries it as a Zod-backed response, which keeps the handler's return type exact.
 */
export const sharedErrorResponses = Object.fromEntries(
  errorResponseOptions.map((option) => [
    option.code,
    { description: option.description, content: { [problemJsonType]: { schema: errorBodySchema(option) } } },
  ]),
) as Record<ErrorCode, ErrorResponse>;

/** Each error response component by name, with the description a folded response must carry. */
export const errorResponseComponents: ReadonlyMap<string, string> = new Map(errorResponseOptions.map(({ name, description }) => [name, description]));

/** Registers each error body under `components/schemas` and its response, headers included, under `components/responses`. */
export const registerAllErrorResponses = (registry: OpenAPIRegistry) => {
  for (const option of [...errorResponseOptions, serviceUnavailableOption]) {
    registry.register(option.name, option.code === 503 ? errorBodySchema(option) : sharedErrorResponses[option.code].content[problemJsonType].schema);
    registry.registerComponent('responses', option.name, {
      description: option.description,
      headers: { ...requestIdHeader, ...('headers' in option ? option.headers : {}) },
      content: { [problemJsonType]: { schema: { $ref: `#/components/schemas/${option.name}` } } },
    });
  }
};
