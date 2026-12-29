// review:unreviewed

import { httpInstrumentationMiddleware } from '@hono/otel';
import { OpenAPIHono } from '@hono/zod-openapi';
import { context, type Context as OtelContext, type Span, SpanKind, type SpanOptions, SpanStatusCode, trace } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import type { Context, MiddlewareHandler, Next } from 'hono';
import { csrf } from 'hono/csrf';
import { routePath } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import { appConfig } from 'shared';
import { releaseHeader, requestIdHeader } from 'shared/api-constants';
import { AppError } from '#/core/app-error';
import type { Env, RequestContext } from '#/core/context';
import { env } from '#/env';
import { getCrossSiteRequests } from '#/lib/module';
import { rejectionSpanAttributes, setRequestSpanAttributes } from '#/lib/request-span';
import { TracedRequest, tracedRequestKey } from '#/lib/traced-request';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { compressResponse } from '#/middlewares/compress';
import { releaseHeaderMiddleware } from '#/middlewares/release-header';
import { setRequestId } from '#/middlewares/request-id';
import { requestLoggerMiddleware } from '#/middlewares/request-logger';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';
import { hasApiKeyHeader } from '#/modules/service-accounts/helpers/api-key';
import { runWithLogContext } from '#/utils/logger';

export const requestMiddlewares = new OpenAPIHono<Env>();

// Mounted before the log context, which replaces the request a dispatch in process takes its id from.
requestMiddlewares.use('*', setRequestId);

// Every downstream log carries the request ids.
requestMiddlewares.use('*', (ctx, next) => runWithLogContext(ctx, () => next()));

// Omit X-Frame-Options when CSP `frame-ancestors` is set (browsers reading only X-Frame-Options would reject the frame).
// Mounted before `secureHeaders` to run after it sets the header.
requestMiddlewares.use('*', async (ctx, next) => {
  await next();
  if (ctx.res.headers.get('Content-Security-Policy')?.includes('frame-ancestors')) ctx.res.headers.delete('X-Frame-Options');
});

// Default to `private, no-store` to prevent shared caches from serving one user's response to another.
requestMiddlewares.use('*', async (ctx, next) => {
  await next();
  if (!ctx.res.headers.has('Cache-Control')) ctx.res.headers.set('Cache-Control', 'private, no-store');
});

requestMiddlewares.use('*', releaseHeaderMiddleware);

requestMiddlewares.use(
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

/** Runs the rest of the chain, then records on the open span a crash behind a redirect: `@hono/otel` records a 5xx alone. */
const nextRecordingCrash = async (ctx: Context<Env>, next: Next) => {
  await next();
  const span = trace.getActiveSpan();
  if (!span || !ctx.error || ctx.res.status >= 500) return;
  span.recordException(ctx.error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: ctx.error.message });
};

/** Opens a request's server span, or an internal span for a request dispatched in process inside another. */
export const instrumentRequest: MiddlewareHandler<Env> = (ctx, next) => {
  if (context.active().getValue(tracedRequestKey))
    return openDispatchSpan(ctx, async () => {
      await nextRecordingCrash(ctx, next);
      // The outer request's span records its own response alone: a rejected tool call shows on this one.
      trace.getActiveSpan()?.setAttributes(rejectionSpanAttributes(ctx.var.rejection));
    });
  const request = new TracedRequest(handlerRoute(ctx), ctx.req.method);
  return context.with(context.active().setValue(tracedRequestKey, request), () =>
    openRequestSpan(ctx, async () => {
      // Records who the guards say the request acts as before the span ends; the request's start time picks its day.
      const startedAt = new Date();
      try {
        await nextRecordingCrash(ctx, next);
        setRequestSpanAttributes(ctx, startedAt);
      } finally {
        request.open = false;
      }
    }),
  );
};

const isUntraced = (ctx: RequestContext) => getCrossSiteRequests().some((request) => request.untraced && request.matches(ctx));

// An untraced request's queries and outbound calls make no spans either.
requestMiddlewares.use('*', (ctx, next) => (isUntraced(ctx) ? context.with(suppressTracing(context.active()), next) : instrumentRequest(ctx, next)));

requestMiddlewares.use('*', (ctx, next) => (isUntraced(ctx) ? next() : requestLoggerMiddleware(ctx, next)));

// Requests with an API key or access token skip CSRF: no CORS grant lets a page on another origin add either header.
const csrfMiddleware = csrf({ origin: appConfig.frontendUrl });
const carriesMachineProof = (ctx: RequestContext) => hasApiKeyHeader(ctx) || bearerJwtFrom(ctx) !== null;
const isCrossSiteRequest = (ctx: RequestContext) => getCrossSiteRequests().some((request) => request.matches(ctx));
/** The CSRF check of a request that needs one, run apart from the chain: only its own 403 becomes the `csrf` rejection. */
export const csrfCheck: MiddlewareHandler<Env> = async (ctx, next) => {
  if (!carriesMachineProof(ctx) && !isCrossSiteRequest(ctx))
    await csrfMiddleware(ctx, async () => {}).catch(() => {
      throw new AppError(403, 'forbidden', 'warn', { rejectionReason: 'csrf' });
    });
  await next();
};
requestMiddlewares.use('*', csrfCheck);

requestMiddlewares.use('*', dynamicBodyLimit);

requestMiddlewares.use('*', compressResponse);
