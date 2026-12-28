// review:reviewed by:flipvanhaaren (2026-12-16, 8dbb0614)

import { onlineManager } from '@tanstack/react-query';
import type { CreateClientConfig } from 'sdk/client.gen';
import { zApiError } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { releaseHeader, requestIdHeader } from 'shared/api-constants';
import { embeddedSessionHeader, pageHiddenHeader } from 'shared/embedded-session';
import { z } from 'zod';
import { ApiError, gatewayStatuses, NetworkError } from '~/lib/api';
import { reportNetworkFailure, reportReachable } from '~/lib/connectivity';
import { embeddedSessionSecret, isEmbedded } from '~/lib/embedded-context';
import { reportRejectedResponse, setPageSessionBaggage } from '~/lib/monitoring';
import { noteOwnWrite } from '~/lib/own-writes';
import { isPageVisible } from '~/lib/page-visibility';
import { isReadRejection, noteRateLimit, waitForReadRateLimit } from '~/lib/rate-limits';
import { noteServerDate } from '~/lib/server-clock';
import { serverDownStore } from '~/lib/server-down-store';
import { noteApiRelease, takesUpdates } from '~/service-worker/app-update';

// 4xx statuses omit `type` so HTTP status determines the error.
const apiErrorFromStatus = (status: number) => {
  const type = gatewayStatuses.has(status) ? 'service_unavailable' : status >= 500 ? 'server_error' : undefined;
  return new ApiError({ status, type, severity: status >= 500 ? 'error' : 'warn' });
};

// Matches RFC 9457 API error bodies while passing through extension members.
const errorBodySchema = zApiError.partial().required({ type: true, status: true }).loose();

const failedResponseError = async (response: Response) => {
  const body = errorBodySchema.safeParse(await response.json().catch(() => null)).data;
  const error = body ? new ApiError(body) : apiErrorFromStatus(response.status);
  if (error.type === 'service_unavailable') serverDownStore.getState().setDown(true);
  return error;
};

/** The SDK's error interceptor: an ok response whose body fails the response check becomes an `ApiError` the user can report. */
export const rejectedResponseError = (error: unknown, response: Response | undefined, request: Request | undefined) => {
  if (!response?.ok || !request || !(error instanceof z.ZodError)) return error;
  const path = new URL(request.url).pathname;
  reportRejectedResponse(error, path, response.status);
  return new ApiError({
    status: response.status,
    type: 'unexpected_response',
    severity: 'error',
    // The fields that failed, without their values: the report is for the user to paste anywhere.
    detail: error.issues.map((issue) => issue.path.join('.')).join(', '),
    instance: response.headers.get(requestIdHeader) ?? undefined,
    version: response.headers.get(releaseHeader) ?? undefined,
    method: request.method,
    path,
  });
};

// Pending request duration that triggers a connectivity probe for hanging links.
const responseWaitMs = 3000;
// Short timeout for requests fired while already offline.
const offlineResponseWaitMs = 1000;
// Hard timeouts for reads, writes (including uploads), and JSON response bodies.
const readLimitMs = 30_000;
const writeLimitMs = 60_000;
const jsonBodyLimitMs = 30_000;

const isRead = (request: Request) => request.method === 'GET' || request.method === 'HEAD';

// Sends one request and updates connectivity, server-down, rate-limit, and release state.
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
    // Firefox only honors `keepalive` passed in fetch init, not on the Request object.
    response = await fetch(request, { signal: AbortSignal.any([request.signal, unreachable.signal]), keepalive: request.keepalive });
    noteServerDate(response.headers.get('date'), sentAt);
    if (!isRead(request)) noteOwnWrite(response.headers.get(requestIdHeader));
    clearTimeout(slowResponse);
    clearTimeout(limit);
    // Buffer JSON bodies here to enforce `jsonBodyLimitMs` before downstream parsing.
    if (response.body && response.headers.get('content-type')?.includes('json')) {
      limit = setTimeout(giveUp, jsonBodyLimitMs);
      const { status, statusText, headers } = response;
      response = new Response(await response.arrayBuffer(), { status, statusText, headers });
    }
  } catch (error) {
    // Re-throw caller-initiated aborts unchanged.
    if (!unreachable.signal.aborted && !(error instanceof TypeError)) throw error;
    void reportNetworkFailure();
    throw new NetworkError('Failed to fetch: the API is unreachable', { cause: error });
  } finally {
    clearTimeout(slowResponse);
    clearTimeout(limit);
    stopListening();
  }
  // Gateway statuses do not prove the API itself is reachable.
  if (!gatewayStatuses.has(response.status)) reportReachable();
  if (response.status < 500) serverDownStore.getState().setDown(false);
  noteRateLimit(response);
  if (takesUpdates()) noteApiRelease(response.headers.get(releaseHeader));
  return response;
};

/** Fetches an API request, retrying reads automatically when held by the read rate limit. */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  // Firefox drops `keepalive` when constructing a Request from another Request.
  const keepalive = input instanceof Request ? input.keepalive : init?.keepalive;
  const request = new Request(input, { ...init, credentials: 'include', keepalive });
  // Only pages that receive update prompts send their release header for `update_required` checks.
  if (takesUpdates()) request.headers.set(releaseHeader, __APP_VERSION__);
  // Embedded session header stays empty until the handoff completes.
  if (isEmbedded) {
    request.headers.set(embeddedSessionHeader, embeddedSessionSecret());
    if (!isPageVisible()) request.headers.set(pageHiddenHeader, 'true');
  }
  setPageSessionBaggage(request.headers);

  for (;;) {
    // Wait for rate-limit headroom before starting per-request timeouts.
    if (isRead(request)) await waitForReadRateLimit(request.signal);
    const response = await send(request);
    if (response.ok) return response;
    // Only reads wait on the read rate limiter; retry non-read rejections via caller logic.
    if (!isRead(request) || !isReadRejection(response)) throw await failedResponseError(response);
  }
};

/** Runtime config for the generated SDK client: {@link https://heyapi.dev/openapi-ts/get-started} */
export const createClientConfig: CreateClientConfig = (baseConfig) => ({
  ...baseConfig,
  baseUrl: appConfig.apiUrl,
  responseStyle: 'data',
  throwOnError: true,
  fetch: apiFetch,
});
