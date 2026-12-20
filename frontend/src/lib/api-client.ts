// review:reviewed by:flipvanhaaren (2026-12-16, 8dbb0614)

import { onlineManager } from '@tanstack/react-query';
import type { CreateClientConfig } from 'sdk/client.gen';
import { zApiError } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { embeddedSessionHeader } from 'shared/embedded-session';
import { releaseHeader } from 'shared/release-header';
import { ApiError, gatewayStatuses, NetworkError } from '~/lib/api';
import { reportNetworkFailure, reportReachable } from '~/lib/connectivity';
import { embeddedSessionSecret, isEmbedded } from '~/lib/embedded-context';
import { setPageSessionBaggage } from '~/lib/monitoring';
import { noteOwnWrite } from '~/lib/own-writes';
import { isReadRefusal, recordRateLimit, waitForReadRateLimit } from '~/lib/rate-limits';
import { noteServerDate } from '~/lib/server-clock';
import { serverDownStore } from '~/lib/server-down-store';
import { noteApiRelease, takesUpdates } from '~/service-worker/app-update';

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

const isRead = (request: Request) => request.method === 'GET' || request.method === 'HEAD';

/**
 * Sends a request once and reports what its answer says about the service and the rate limits.
 * @throws {NetworkError} Without a response, or a JSON body, within its limit.
 */
const send = async (request: Request): Promise<Response> => {
  const unreachable = new AbortController();
  const giveUp = () => unreachable.abort();
  const stopListening = onlineManager.subscribe((online) => {
    if (!online) giveUp();
  });
  const slowResponse = onlineManager.isOnline()
    ? setTimeout(() => void reportNetworkFailure(), responseWaitMs)
    : setTimeout(giveUp, offlineResponseWaitMs);
  let limit = setTimeout(giveUp, isRead(request) ? readLimitMs : writeLimitMs);
  const sentAt = Date.now();
  let response: Response;

  try {
    // Firefox takes `keepalive` from the fetch call alone, never from the request
    response = await fetch(request, { signal: AbortSignal.any([request.signal, unreachable.signal]), keepalive: request.keepalive });
    noteServerDate(response.headers.get('date'), sentAt);
    if (!isRead(request)) noteOwnWrite(response.headers.get('x-request-id'));
    clearTimeout(slowResponse);
    clearTimeout(limit);
    // A JSON body is read here to enforce `jsonBodyLimitMs`, and parsed later from memory.
    if (response.body && response.headers.get('content-type')?.includes('json')) {
      limit = setTimeout(giveUp, jsonBodyLimitMs);
      const { status, statusText, headers } = response;
      response = new Response(await response.arrayBuffer(), { status, statusText, headers });
    }
  } catch (error) {
    // The caller's own abort passes through.
    if (!unreachable.signal.aborted && !(error instanceof TypeError)) throw error;
    void reportNetworkFailure();
    // A write then pauses and is stored for replay.
    throw new NetworkError('Failed to fetch: the API is unreachable', { cause: error });
  } finally {
    clearTimeout(slowResponse);
    clearTimeout(limit);
    stopListening();
  }
  // A gateway status does not prove the API is reachable; the connectivity probe reads it the same way.
  if (!gatewayStatuses.has(response.status)) reportReachable();
  // Below 500 the API itself answered: the service is back.
  if (response.status < 500) serverDownStore.getState().setDown(false);
  recordRateLimit(response);
  if (takesUpdates()) noteApiRelease(response.headers.get(releaseHeader));
  return response;
};

/** A read the read rate limit refuses waits and goes again, until it is let through or its signal aborts. */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  // Firefox drops `keepalive` from a request built from another one
  const keepalive = input instanceof Request ? input.keepalive : init?.keepalive;
  const request = new Request(input, { ...init, credentials: 'include', keepalive });
  // Only a page that hears of a new release names its own: the API then answers `update_required` to a request it cannot read.
  if (takesUpdates()) request.headers.set(releaseHeader, __APP_VERSION__);
  // With this header the API reads only the embedded session; the token stays empty until the handoff.
  if (isEmbedded) request.headers.set(embeddedSessionHeader, embeddedSessionSecret());
  setPageSessionBaggage(request.headers);

  for (;;) {
    // The wait runs before the request's own limits start.
    if (isRead(request)) await waitForReadRateLimit(request.signal);
    const response = await send(request);
    if (response.ok) return response;
    // Only a read waited above: any other refused request would go again at once.
    if (!isRead(request) || !isReadRefusal(response)) throw await failedResponseError(response);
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
