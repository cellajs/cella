import { onlineManager } from '@tanstack/react-query';
import type { CreateClientConfig } from 'sdk/client.gen';
import { appConfig } from 'shared';
import { embeddedSessionHeader } from 'shared/embedded-session';
import { currentSchemaVersion } from 'shared/schema-evolution';
import { ApiError, type ApiErrorInit, gatewayStatuses, NetworkError } from '~/lib/api';
import { embeddedSessionToken, isEmbedded } from '~/lib/embedded-context';
import { noteOwnWrite } from '~/lib/own-writes';
import { recordReportedBudgets, reportsSpent, untilReadBudget } from '~/lib/reported-budgets';
import { alertStore } from '~/modules/common/alerter/alert-store';
import { reportNetworkFailure, reportReachable } from '~/query/offline/connectivity';

/** The error for a response without the API's error body, as a proxy or load balancer sends one; a 4xx gets no type, so its status describes it. */
const apiErrorFromStatus = (status: number) => {
  const type = gatewayStatuses.has(status) ? 'service_unavailable' : status >= 500 ? 'server_error' : undefined;
  return new ApiError({ status: status as ApiErrorInit['status'], type, severity: status >= 500 ? 'error' : 'warn' });
};

/** The error of a failed response: its API error body, or {@link apiErrorFromStatus} for a body without a type. One that says the service is down raises the down alert. */
const failedResponseError = async (response: Response) => {
  const body: ApiErrorInit | null = await response.json().catch(() => null);
  const error = body?.type ? new ApiError(body) : apiErrorFromStatus(response.status);
  if (error.type === 'service_unavailable') alertStore.getState().setDownAlert(true);
  return error;
};

/**
 * A request without a response by then starts the connectivity probe: a link that drops packets leaves requests
 * waiting. A slow answer that starts a probe of a reachable API costs one HEAD.
 */
const responseWaitMs = 3000;

/**
 * The wait of a request sent while the app is offline, which then fails: on a link that drops packets it would hang
 * until `readLimitMs`, and a boot that reads what it never cached waits on each read in turn. An answer by then still
 * counts, and brings the app back online.
 */
const offlineResponseWaitMs = 1000;

/**
 * A read without a response by then fails as unreachable, whatever the probe found: the API answers while this request's
 * own connection does not.
 */
const readLimitMs = 30_000;

/**
 * A write without a response by then fails as unreachable, as a read does: its upload is part of the wait. One cut off
 * may have been applied, and its replay by `stx` finds it done.
 */
const writeLimitMs = 60_000;

/** A JSON body that has not arrived by then, counted from its headers, fails as unreachable. Other bodies, such as a stream, take their time. */
const jsonBodyLimitMs = 30_000;

/** One abort per request still waiting for its response or its JSON body. */
const waitingRequests = new Set<AbortController>();

/** Fails a waiting request as a network error: a write then pauses and is stored for replay, a read stops waiting. */
const abortUnreachable = (controller: AbortController) => controller.abort(new NetworkError('Failed to fetch: the API is unreachable'));

onlineManager.subscribe((online) => {
  if (!online) for (const controller of waitingRequests) abortUnreachable(controller);
});

/** Times a read the read budget refused goes again, each after the budget's window: other tabs and devices spend the budget too. */
const maxReadResends = 2;

/**
 * Sends a request once and reports what its answer says about the service and the budgets.
 * @throws {NetworkError} Without a response, or a JSON body, within its limit.
 */
const send = async (request: Request): Promise<Response> => {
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
    if (!['GET', 'HEAD'].includes(request.method)) noteOwnWrite(response.headers.get('x-request-id'));
    clearTimeout(slowResponse);
    clearTimeout(noResponse);
    // A JSON body is read here, under its own limit: its reader then reads it from memory.
    if (response.body && response.headers.get('content-type')?.includes('json')) {
      noBody = setTimeout(() => abortUnreachable(unreachable), jsonBodyLimitMs);
      const { status, statusText, headers } = response;
      response = new Response(await response.arrayBuffer(), { status, statusText, headers });
    }
  } catch (error) {
    // No HTTP response or a body cut off: probe connectivity. An abort of ours fails with its reason, whatever a body read threw.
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
  // A gateway answering for an absent API proves nothing, as the probe also reads it.
  if (!gatewayStatuses.has(response.status)) reportReachable();
  // Below 500 the API itself answered: the service is back. A 5xx leaves a raised alert as it is.
  if (response.status < 500) alertStore.getState().setDownAlert(false);
  recordReportedBudgets(response);
  return response;
};

/**
 * The one way to the API: reports what each answer says about the service, whichever call made the request, and throws a
 * failed response as an {@link ApiError}. A GET waits while the read budget is spent, and one the budget refuses goes
 * again once it has reads left: no reader sees that refusal.
 */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  // OTel FetchInstrumentation drops the init argument when the input is a Request: credentials go on the Request.
  const request = new Request(input, { ...init, credentials: 'include' });
  request.headers.set('x-client-version', String(currentSchemaVersion));
  // An embedded page names its session by the token in its memory, empty before the handoff: the API then reads that
  // session alone, bound to the browser key cookie, and never the app's own.
  if (isEmbedded) request.headers.set(embeddedSessionHeader, embeddedSessionToken());
  const isRead = request.method === 'GET';

  for (let resends = 0; ; ) {
    // The wait runs before the request's own limits start.
    const asksAgain = isRead && (await untilReadBudget(request.signal));
    const response = await send(request);
    if (response.ok) return response;
    // A refusal reports the budget of the limiter that refused: a route's own limiter says nothing of the read budget.
    const refusedByReadBudget = isRead && response.status === 429 && reportsSpent(response, 'read');
    // A read that asked again for every held read keeps its resends.
    if (!refusedByReadBudget || (!asksAgain && ++resends > maxReadResends)) throw await failedResponseError(response);
  }
};

/** Runtime config for the generated API client (SDK output in /sdk/gen/): {@link https://heyapi.dev/openapi-ts/get-started} */
export const createClientConfig: CreateClientConfig = (baseConfig) => ({
  ...baseConfig,
  baseUrl: appConfig.backendUrl,
  responseStyle: 'data',
  throwOnError: true,
  fetch: apiFetch,
});
