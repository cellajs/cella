// review status:unreviewed

import { httpInstrumentationMiddleware } from '@hono/otel';
import { OpenAPIHono } from '@hono/zod-openapi';
import { context, type Context as OtelContext, type Span, SpanKind, type SpanOptions, trace } from '@opentelemetry/api';
import { unsuppressTracing } from '@opentelemetry/core';
import type { Context, MiddlewareHandler } from 'hono';
import { csrf } from 'hono/csrf';
import { routePath } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import { appConfig } from 'shared';
import { releaseHeader } from 'shared/release-header';
import type { Env, RequestContext } from '#/core/context';
import { env } from '#/env';
import { getCrossSiteRequests } from '#/lib/module';
import { setRequestSpanAttributes } from '#/lib/request-span';
import { TracedRequest, tracedRequestKey } from '#/lib/traced-request';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { compressResponse } from '#/middlewares/compress';
import { loggerMiddleware } from '#/middlewares/logger';
import { releaseHeaderMiddleware } from '#/middlewares/release-header';
import { requestIdHeader, setRequestId } from '#/middlewares/request-id';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';
import { hasApiKeyHeader } from '#/modules/service-accounts/helpers/api-key';
import { runWithLogContext } from '#/utils/logger';

export const app = new OpenAPIHono<Env>();

// First in the chain: every downstream log carries the request ids.
app.use('*', (ctx, next) => runWithLogContext(ctx, () => next()));

// A response with CSP `frame-ancestors` sends no X-Frame-Options: a browser reading only that header refuses the frame.
// Mounted ahead of `secureHeaders`: its code after `next()` runs once the header is set.
app.use('*', async (ctx, next) => {
  await next();
  if (ctx.res.headers.get('Content-Security-Policy')?.includes('frame-ancestors')) ctx.res.headers.delete('X-Frame-Options');
});

// A response without its own Cache-Control is never cached: a shared cache would hand one person's answer to the next.
app.use('*', async (ctx, next) => {
  await next();
  if (!ctx.res.headers.has('Cache-Control')) ctx.res.headers.set('Cache-Control', 'private, no-store');
});

app.use('*', releaseHeaderMiddleware);

app.use(
  '*',
  secureHeaders({
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: 'max-age=31536000; includeSubDomains; preload',
    permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
    overwrite: false,
  }),
);

// After `next()` a middleware's `routePath(ctx)` is its own `*`: the handler's route is the last one matched.
const handlerRoute = (ctx: Context) => routePath(ctx, -1);

// The span records the response's request id: a trace is searchable by the id a user quotes.
const requestSpanConfig = {
  serviceName: appConfig.name,
  serviceVersion: env.RELEASE_SHA,
  captureRequestHeaders: ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', releaseHeader],
  captureResponseHeaders: [requestIdHeader],
  spanNameFactory: (ctx: Context) => `${ctx.req.method} ${handlerRoute(ctx)}`,
  getRoute: handlerRoute,
};
const openRequestSpan = httpInstrumentationMiddleware(requestSpanConfig);

// `@hono/otel` opens its span through the four-argument `startActiveSpan`: this proxy makes that span internal.
const internalSpans = new Proxy(trace.getTracer('@hono/otel'), {
  get: (tracer, key, receiver) =>
    key === 'startActiveSpan'
      ? (name: string, options: SpanOptions, parent: OtelContext, run: (span: Span) => unknown) =>
          tracer.startActiveSpan(name, { ...options, kind: SpanKind.INTERNAL }, parent, run)
      : Reflect.get(tracer, key, receiver),
});
const openDispatchSpan = httpInstrumentationMiddleware({ ...requestSpanConfig, tracer: internalSpans });

/** Opens a request's server span, or an internal span for a request dispatched in process inside another. */
export const instrumentRequest: MiddlewareHandler<Env> = (ctx, next) => {
  if (context.active().getValue(tracedRequestKey)) return openDispatchSpan(ctx, next);
  const request = new TracedRequest(handlerRoute(ctx), ctx.req.method);
  const lifted = unsuppressTracing(context.active()).setValue(tracedRequestKey, request);
  return context.with(lifted, () =>
    openRequestSpan(ctx, async () => {
      // Records who the guards say the request acts as before the span ends; the request's start time picks its day.
      const startedAt = new Date();
      try {
        await next();
        await setRequestSpanAttributes(ctx, startedAt);
      } finally {
        request.open = false;
      }
    }),
  );
};

const isUntraced = (ctx: RequestContext) => getCrossSiteRequests().some((request) => request.untraced && request.matches(ctx));

app.use('*', (ctx, next) => (isUntraced(ctx) ? next() : instrumentRequest(ctx, next)));

app.use('*', setRequestId);

app.use('*', (ctx, next) => (isUntraced(ctx) ? next() : loggerMiddleware(ctx, next)));

// Requests with an API key or access token skip CSRF: no CORS grant lets a page on another origin add either header.
const csrfMiddleware = csrf({ origin: appConfig.frontendUrl });
const carriesMachineProof = (ctx: RequestContext) => hasApiKeyHeader(ctx) || bearerJwtFrom(ctx) !== null;
const isCrossSiteRequest = (ctx: RequestContext) => getCrossSiteRequests().some((request) => request.matches(ctx));
app.use('*', (ctx, next) => (carriesMachineProof(ctx) || isCrossSiteRequest(ctx) ? next() : csrfMiddleware(ctx, next)));

app.use('*', dynamicBodyLimit);

app.use('*', compressResponse);
