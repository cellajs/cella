// review status:unreviewed

import type { ClientErrorStatusCode, ServerErrorStatusCode } from 'hono/utils/http-status';
import type { ApiError as ApiErrorPayload } from 'sdk';

/** Members every error body may set; any other is an extension member. */
type ProblemFields = Pick<
  ApiErrorPayload,
  'type' | 'title' | 'detail' | 'instance' | 'severity' | 'entityType' | 'version' | 'path' | 'method' | 'timestamp'
>;

/** An RFC 9457 error body; a client-made error sets only the members it knows. */
export type ApiErrorInit = Partial<ProblemFields> & {
  status: ClientErrorStatusCode | ServerErrorStatusCode;
  [member: string]: ApiErrorPayload[string];
};

/** `declare` types the copied members and emits no class fields. */
export class ApiError extends Error {
  [member: string]: unknown;
  declare status: ApiErrorInit['status'];
  declare type?: ProblemFields['type'];
  declare instance?: ProblemFields['instance'];
  declare entityType?: ProblemFields['entityType'];
  declare severity?: ProblemFields['severity'];
  declare version?: ProblemFields['version'];
  declare path?: ProblemFields['path'];
  declare method?: ProblemFields['method'];
  declare timestamp?: ProblemFields['timestamp'];

  constructor({ detail, title, ...fields }: ApiErrorInit) {
    super(detail ?? fields.type ?? title ?? `HTTP ${fields.status}`);
    Object.assign(this, fields);
    this.name = title ?? fields.type ?? 'ApiError';
  }
}

/** The request got no answer from the API. */
export class NetworkError extends Error {
  override readonly name = 'NetworkError';
}

export const isNetworkError = (error: unknown): error is NetworkError => error instanceof NetworkError;

/** True for a 429, also when it is the `cause` of a wrapping error. */
export const isRateLimited = (error: unknown): boolean =>
  error instanceof ApiError ? error.status === 429 : error instanceof Error && isRateLimited(error.cause);

/** True for the API's answer to a request it cannot read from a page on another release. */
export const isUpdateRequired = (error: unknown): boolean => error instanceof ApiError && error.type === 'update_required';

/** Statuses a proxy answers while the API behind it is down or slow, e.g. during a deploy. */
export const gatewayStatuses: ReadonlySet<number> = new Set([502, 503, 504]);
