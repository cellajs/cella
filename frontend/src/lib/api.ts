// review:reviewed by:flipvanhaaren (2026-12-16, 758efe3c)

import type { zApiError } from 'sdk/zod.gen';
import type { z } from 'zod';

/** An RFC 9457 error body with its extension members; a client-made error sets only the members it knows. */
type ApiErrorInit = Partial<z.infer<typeof zApiError>> & { status: number; [member: string]: unknown };

/** The error body as an `Error`. `declare` types the copied members and emits no class fields. */
export class ApiError extends Error {
  [member: string]: unknown;
  declare status: number;
  declare type?: ApiErrorInit['type'];
  declare title?: ApiErrorInit['title'];
  declare detail?: ApiErrorInit['detail'];
  declare instance?: ApiErrorInit['instance'];
  declare entityType?: ApiErrorInit['entityType'];
  declare severity?: ApiErrorInit['severity'];
  declare version?: ApiErrorInit['version'];
  declare path?: ApiErrorInit['path'];
  declare method?: ApiErrorInit['method'];
  declare timestamp?: ApiErrorInit['timestamp'];

  constructor(body: ApiErrorInit) {
    super(body.detail ?? body.type ?? `HTTP ${body.status}`);
    Object.assign(this, body);
    this.name = 'ApiError';
  }
}

/** The request got no answer from the API. */
export class NetworkError extends Error {
  override readonly name = 'NetworkError';
}

export const isNetworkError = (error: unknown): error is NetworkError => error instanceof NetworkError;

export const isRateLimited = (error: unknown): boolean => error instanceof ApiError && error.status === 429;

/** True for the API's answer to a request it cannot read from a page on another release. */
export const isUpdateRequired = (error: unknown): boolean => error instanceof ApiError && error.type === 'update_required';

/** Statuses a proxy answers while the API behind it is down or slow, e.g. during a deploy. */
export const gatewayStatuses: ReadonlySet<number> = new Set([502, 503, 504]);

/** Read from the status: the error body of a proxy names a `type` of its own. */
export const isGatewayError = (error: unknown): boolean => error instanceof ApiError && gatewayStatuses.has(error.status);

/** True when nothing judged the request itself: the same request can succeed later. */
export const isTransient = (error: unknown): boolean => isNetworkError(error) || isGatewayError(error) || isRateLimited(error);
