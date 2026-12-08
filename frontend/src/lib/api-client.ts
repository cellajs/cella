import { onlineManager } from '@tanstack/react-query';
import type { CreateClientConfig } from 'sdk/client.gen';
import { appConfig } from 'shared';
import { embeddedSessionHeader } from 'shared/embedded-session';
import { currentSchemaVersion } from 'shared/schema-evolution';
import { ApiError, type ApiErrorInit, gatewayStatuses } from '~/lib/api';
import { embeddedSessionToken, isEmbedded } from '~/lib/embedded-context';
import { recordReportedBudgets } from '~/lib/reported-budgets';
import { alertStore } from '~/modules/common/alerter/alert-store';
import { reportNetworkFailure, reportReachable } from '~/query/offline/connectivity';

/** For a response without the API's error body, e.g. a proxy's page. A 4xx gets no `type`: its status describes the error. */
const apiErrorFromStatus = (status: number) => {
  const type = gatewayStatuses.has(status) ? 'service_unavailable' : status >= 500 ? 'server_error' : undefined;
  return new ApiError({ status: status as ApiErrorInit['status'], type, severity: status >= 500 ? 'error' : 'warn' });
};

const failedResponseError = async (response: Response) => {
  const body: ApiErrorInit | null = await response.json().catch(() => null);
  const error = body?.type ? new ApiError(body) : apiErrorFromStatus(response.status);
  if (error.type === 'service_unavailable') alertStore.getState().setDownAlert(true);
  return error;
};

/** A request pending this long starts the connectivity probe: a lossy link hangs requests without failing them. */
const responseWaitMs = 3000;

/** A request sent offline fails after this wait: a boot that reads uncached data would wait up to `readLimitMs` per read. */
const offlineResponseWaitMs = 1000;

/** A read pending this long fails as unreachable, even when the probe reaches the API: the read's own connection can hang. */
const readLimitMs = 30_000;

/** A write's upload counts toward this limit. A cut-off write may have been applied; its replay by `stx` finds it done. */
const writeLimitMs = 60_000;

/** A JSON body still arriving this long after its headers fails as unreachable; other bodies, e.g. a stream, have no limit. */
const jsonBodyLimitMs = 30_000;

/** Requests still waiting for a response or a JSON body. */
const waitingRequests = new Set<AbortController>();

/** Aborts with a network error: a write pauses and is stored for replay, a read stops waiting. */
const abortUnreachable = (controller: AbortController) => controller.abort(new TypeError('Failed to fetch: the API is unreachable'));

onlineManager.subscribe((online) => {
  if (!online) for (const controller of waitingRequests) abortUnreachable(controller);
});

/** Fetch for every API request: reports what each response says about the service and throws a failed response as an `ApiError`. */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  // OTel's FetchInstrumentation drops `init` when the input is a `Request`.
  const request = new Request(input, { ...init, credentials: 'include' });
  request.headers.set('x-client-version', String(currentSchemaVersion));
  // The token is empty before the handoff. With this header the API reads only the embedded session, bound to the browser key cookie.
  if (isEmbedded) request.headers.set(embeddedSessionHeader, embeddedSessionToken());
  const unreachable = new AbortController();
  const slowResponse = onlineManager.isOnline()
    ? setTimeout(() => (onlineManager.isOnline() ? void reportNetworkFailure() : abortUnreachable(unreachable)), responseWaitMs)
    : setTimeout(() => abortUnreachable(unreachable), offlineResponseWaitMs);
  const responseLimitMs = ['GET', 'HEAD'].includes(request.method) ? readLimitMs : writeLimitMs;
  const noResponse = setTimeout(() => abortUnreachable(unreachable), responseLimitMs);
  let noBody: ReturnType<typeof setTimeout> | undefined;
  waitingRequests.add(unreachable);
  let response: Response;

  try {
    response = await fetch(new Request(request, { signal: AbortSignal.any([request.signal, unreachable.signal]) }));
    clearTimeout(slowResponse);
    clearTimeout(noResponse);
    // A JSON body is read here to enforce `jsonBodyLimitMs`, and parsed later from memory.
    if (response.body && response.headers.get('content-type')?.includes('json')) {
      noBody = setTimeout(() => abortUnreachable(unreachable), jsonBodyLimitMs);
      const { status, statusText, headers } = response;
      response = new Response(await response.arrayBuffer(), { status, statusText, headers });
    }
  } catch (error) {
    // No response or a cut-off body: probe connectivity. An abort by `unreachable` throws its reason, not the body read's error.
    const failure = unreachable.signal.aborted ? unreachable.signal.reason : error;
    if (failure instanceof TypeError) void reportNetworkFailure();
    throw failure;
  } finally {
    clearTimeout(slowResponse);
    clearTimeout(noResponse);
    clearTimeout(noBody);
    waitingRequests.delete(unreachable);
  }
  // A gateway status does not prove the API is reachable; the connectivity probe reads it the same way.
  if (!gatewayStatuses.has(response.status)) reportReachable();
  // Below 500 the API itself answered; a 5xx leaves a raised alert in place.
  if (response.status < 500) alertStore.getState().setDownAlert(false);
  recordReportedBudgets(response);

  if (response.ok) return response;
  throw await failedResponseError(response);
};

/** Runtime config the generated SDK client reads: {@link https://heyapi.dev/openapi-ts/get-started} */
export const createClientConfig: CreateClientConfig = (baseConfig) => ({
  ...baseConfig,
  baseUrl: appConfig.backendUrl,
  responseStyle: 'data',
  throwOnError: true,
  fetch: apiFetch,
});
