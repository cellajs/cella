import { httpInstrumentationMiddleware } from '@hono/otel';
import { OpenAPIHono } from '@hono/zod-openapi';
import { context, createContextKey, type Context as OtelContext, type Span, SpanKind, type SpanOptions, trace } from '@opentelemetry/api';
import { unsuppressTracing } from '@opentelemetry/core';
import type { Context, MiddlewareHandler } from 'hono';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { appConfig } from 'shared';
import type { Env } from '#/core/context';
import { env } from '#/env';
import { getCrossSiteRequests } from '#/lib/module';
import { setRequestSpanAttributes } from '#/lib/request-span';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { clientVersionMiddleware } from '#/middlewares/client-version';
import { compressResponse } from '#/middlewares/compress';
import { loggerMiddleware } from '#/middlewares/logger';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';
import { hasApiKeyHeader } from '#/modules/service-accounts/helpers/api-key';
import { runWithLogContext } from '#/utils/logger';

export const app = new OpenAPIHono<Env>();

// Ambient log context in AsyncLocalStorage, first in the chain so every downstream log carries request ids
app.use('*', (ctx, next) => runWithLogContext(ctx, () => next()));

// A page that names its own `frame-ancestors` (an LTI platform frames it) sends no X-Frame-Options, which would refuse
// the frame in a browser that reads it alone. Mounted ahead of secureHeaders, so it runs after the header is set.
app.use('*', async (ctx, next) => {
  await next();
  if (ctx.res.headers.get('Content-Security-Policy')?.includes('frame-ancestors')) ctx.res.headers.delete('X-Frame-Options');
});

// A response that names no cache policy is kept by no cache: a shared cache in front of the API would hand one
// person's answer to the next. A route that may be kept, such as health or a key set, names its own.
app.use('*', async (ctx, next) => {
  await next();
  if (!ctx.res.headers.has('Cache-Control')) ctx.res.headers.set('Cache-Control', 'private, no-store');
});

app.use(
  '*',
  secureHeaders({
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: 'max-age=31536000; includeSubDomains; preload',
    permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
    // A route that sets one of these headers keeps its own value.
    overwrite: false,
  }),
);

const requestIdHeader = 'X-Request-Id';

// The span records the request id from the response header: a trace is searchable by the id a user quotes. It also
// records the browser's low-entropy client hints: its brand, its platform and whether it is a phone.
const requestSpanConfig = {
  serviceName: appConfig.name,
  serviceVersion: env.RELEASE_SHA,
  captureRequestHeaders: ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform'],
  captureResponseHeaders: [requestIdHeader],
};
const openRequestSpan = httpInstrumentationMiddleware(requestSpanConfig);

// `@hono/otel` opens its span through the four-argument `startActiveSpan`: here that span is an internal one.
const internalSpans = new Proxy(trace.getTracer('@hono/otel'), {
  get: (tracer, key, receiver) =>
    key === 'startActiveSpan'
      ? (name: string, options: SpanOptions, parent: OtelContext, run: (span: Span) => unknown) =>
          tracer.startActiveSpan(name, { ...options, kind: SpanKind.INTERNAL }, parent, run)
      : Reflect.get(tracer, key, receiver),
});
const openDispatchSpan = httpInstrumentationMiddleware({ ...requestSpanConfig, tracer: internalSpans });

/** Set in the context of a request's span. */
const requestSpanKey = createContextKey('backend request span');

/**
 * Opens a request's server span, after lifting the suppression of tracing on a port of `tracedPorts` (`#/lib/tracing`).
 * A request dispatched in process from inside one, such as an MCP tool call, gets an internal span with its route,
 * status and error, and none of the attributes `setRequestSpanAttributes` gives the request.
 */
export const instrumentRequest: MiddlewareHandler<Env> = (ctx, next) => {
  if (context.active().getValue(requestSpanKey)) return openDispatchSpan(ctx, next);
  const lifted = unsuppressTracing(context.active()).setValue(requestSpanKey, true);
  return context.with(lifted, () =>
    openRequestSpan(ctx, async () => {
      // Who the guards say the request acts as and its days, read before the span ends; its start picks the day.
      const startedAt = new Date();
      await next();
      await setRequestSpanAttributes(ctx, startedAt);
    }),
  );
};

const isUntraced = (ctx: Context<Env>) => getCrossSiteRequests().some((request) => request.untraced && request.matches(ctx));

app.use('*', (ctx, next) => (isUntraced(ctx) ? next() : instrumentRequest(ctx, next)));

// One id per request, generated here and never taken from the caller, so no two requests share one.
app.use('*', (ctx, next) => {
  const requestId = crypto.randomUUID();
  ctx.set('requestId', requestId);
  ctx.header(requestIdHeader, requestId);
  return next();
});

app.use('*', (ctx, next) => (isUntraced(ctx) ? next() : loggerMiddleware(ctx, next)));

// No CORS middleware: the API is same-origin under /api, so other origins get no grant and the browser blocks them.
// CSRF rejects state-changing requests whose Origin header is not the app origin. It protects cookie auth only, so a
// request that carries an API key (the service guard rejects browser origins itself) or an access token skips it: a
// page on another origin cannot add either header without that grant. So does a request a module declares in
// `crossSiteRequests`, each with the protocol that proves it beside the declaration.
const csrfMiddleware = csrf({ origin: appConfig.frontendUrl });
const carriesMachineProof = (ctx: Context<Env>) => hasApiKeyHeader(ctx) || bearerJwtFrom(ctx) !== null;
const isCrossSiteRequest = (ctx: Context<Env>) => getCrossSiteRequests().some((request) => request.matches(ctx));
app.use('*', (ctx, next) => (carriesMachineProof(ctx) || isCrossSiteRequest(ctx) ? next() : csrfMiddleware(ctx, next)));

app.use('*', clientVersionMiddleware);

app.use('*', dynamicBodyLimit);

app.use('*', compressResponse);
