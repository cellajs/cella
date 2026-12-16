// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { CreateClientConfig } from 'sdk/client.gen';
import { zApiError } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { embeddedSessionHeader } from 'shared/embedded-session';
import { releaseHeader } from 'shared/release-header';
import { ApiError, gatewayStatuses, NetworkError } from '~/lib/api';
import { takesUpdates } from '~/lib/app-update';
import { embeddedSessionToken, isEmbedded } from '~/lib/embedded-context';
import { setSessionBaggage } from '~/lib/monitoring';
import { noteOwnWrite } from '~/lib/own-writes';
import { recordRateLimits, reportsSpent, waitForReadRateLimit } from '~/lib/rate-limits';
import { serverDownStore } from '~/lib/server-down-store';
import { reportNetworkFailure, reportReachable } from '~/query/connectivity';
import { noteApiRelease } from '~/query/stale-release';

/** A 4xx gets no `type`: its status describes the error. */
const apiErrorFromStatus = (status: number) => {
  const type = gatewayStatuses.has(status) ? 'service_unavailable' : status >= 500 ? 'server_error' : undefined;
  return new ApiError({ status, type, severity: status >= 500 ? 'error' : 'warn' });
};

/** A body with `type` and `status` is the API's: its other members are checked when present, and extension members pass through. */
const errorBodySchema = zApiError.partial().required({ type: true, status: true }).loose();

const failedResponseError = async (response: Response) => {
  const body = errorBodySchema.safeParse(await response.json().catch(() => null)).data;
  const error = body ? new ApiError(body) : apiErrorFromStatus(response.status);
  if (error.type === 'service_unavailable') serverDownStore.getState().setDown(true);
  return error;
};

/** A request pending this long starts the connectivity probe: a lossy link hangs requests without failing them. */
const responseWaitMs = 3000;

/** A request sent offline fails after this wait, kept short for a boot that reads uncached data. */
const offlineResponseWaitMs = 1000;

/** A read pending this long fails as unreachable: its connection can hang while the probe reaches the API. */
const readLimitMs = 30_000;

/** Includes the upload; a cut-off write may have been applied, and its replay by `stx` finds it done. */
const writeLimitMs = 60_000;

/** A JSON body still arriving this long after its headers fails as unreachable; other bodies have no limit. */
const jsonBodyLimitMs = 30_000;

/** Requests still waiting for a response or a JSON body. */
const waitingRequests = new Set<AbortController>();

/** Aborts with a network error: a write pauses and is stored for replay, a read stops waiting. */
const abortUnreachable = (controller: AbortController) => controller.abort(new NetworkError('Failed to fetch: the API is unreachable'));

onlineManager.subscribe((online) => {
  if (!online) for (const controller of waitingRequests) abortUnreachable(controller);
});

/** Most resends of a read the read rate limit refused: other tabs and devices count toward it too. */
const maxReadResends = 2;

const isRead = (request: Request) => request.method === 'GET' || request.method === 'HEAD';

/**
 * Sends a request once and reports what its answer says about the service and the rate limits.
 * @throws {NetworkError} Without a response, or a JSON body, within its limit.
 */
const send = async (request: Request): Promise<Response> => {
  const unreachable = new AbortController();
  const slowResponse = onlineManager.isOnline()
    ? setTimeout(() => (onlineManager.isOnline() ? void reportNetworkFailure() : abortUnreachable(unreachable)), responseWaitMs)
    : setTimeout(() => abortUnreachable(unreachable), offlineResponseWaitMs);
  const noResponse = setTimeout(() => abortUnreachable(unreachable), isRead(request) ? readLimitMs : writeLimitMs);
  let noBody: ReturnType<typeof setTimeout> | undefined;
  waitingRequests.add(unreachable);
  let response: Response;

  try {
    response = await fetch(new Request(request, { signal: AbortSignal.any([request.signal, unreachable.signal]) }));
    if (!isRead(request)) noteOwnWrite(response.headers.get('x-request-id'));
    clearTimeout(slowResponse);
    clearTimeout(noResponse);
    // A JSON body is read here to enforce `jsonBodyLimitMs`, and parsed later from memory.
    if (response.body && response.headers.get('content-type')?.includes('json')) {
      noBody = setTimeout(() => abortUnreachable(unreachable), jsonBodyLimitMs);
      const { status, statusText, headers } = response;
      response = new Response(await response.arrayBuffer(), { status, statusText, headers });
    }
  } catch (error) {
    // An abort by `unreachable` throws its reason, not the body read's error.
    let failure: unknown = unreachable.signal.aborted ? unreachable.signal.reason : error;
    if (failure instanceof TypeError) failure = new NetworkError(failure.message, { cause: failure });
    if (failure instanceof NetworkError) void reportNetworkFailure();
    throw failure;
  } finally {
    clearTimeout(slowResponse);
    clearTimeout(noResponse);
    clearTimeout(noBody);
    waitingRequests.delete(unreachable);
  }
  // A gateway status does not prove the API is reachable; the connectivity probe reads it the same way.
  if (!gatewayStatuses.has(response.status)) reportReachable();
  // Below 500 the API itself answered: the service is back.
  if (response.status < 500) serverDownStore.getState().setDown(false);
  recordRateLimits(response);
  if (takesUpdates()) noteApiRelease(response.headers.get(releaseHeader));
  return response;
};

/** A read the read rate limit refuses goes again: its caller sees that refusal only after `maxReadResends` resends. */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  // OTel FetchInstrumentation drops the init argument when the input is a Request: credentials go on the Request.
  const request = new Request(input, { ...init, credentials: 'include' });
  // Only a page that hears of its update names its release: the API then answers `update_required` to a request it cannot read.
  if (takesUpdates()) request.headers.set(releaseHeader, __APP_VERSION__);
  // With this header the API reads only the embedded session; the token stays empty until the handoff.
  if (isEmbedded) request.headers.set(embeddedSessionHeader, embeddedSessionToken());
  setSessionBaggage(request.headers);

  for (let resends = 0; ; ) {
    // The wait runs before the request's own limits start.
    const asksAgain = isRead(request) && (await waitForReadRateLimit(request.signal));
    const response = await send(request);
    if (response.ok) return response;
    // A refusal reports only the limiter that refused: a route's own limiter says nothing of the read rate limit.
    const refusedByReadRateLimit = isRead(request) && response.status === 429 && reportsSpent(response, 'read');
    // A read that asked again for every held read keeps its resends.
    if (!refusedByReadRateLimit || (!asksAgain && ++resends > maxReadResends)) throw await failedResponseError(response);
  }
};

/** Runtime config the generated SDK client reads: {@link https://heyapi.dev/openapi-ts/get-started} */
export const createClientConfig: CreateClientConfig = (baseConfig) => ({
  ...baseConfig,
  baseUrl: appConfig.apiUrl,
  responseStyle: 'data',
  throwOnError: true,
  fetch: apiFetch,
});
