// review:unreviewed

import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { appConfig } from 'shared';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { baseDb as db } from '#/db/db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { generateApiKey } from '#/modules/service-accounts/helpers/api-key';
import { log } from '#/utils/logger';
import { adminRole, collectingExporter, defaultHeaders, type ExportedSpan } from './fixtures';
import { authCookie, createTestOrganization, createTestUser, insertTestSession } from './helpers';
import { bearerHeaders, serviceAccountWithKey, startTestOauthServer } from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';

interface CapturedResponse {
  status: number;
  headers: Headers;
  body: Record<string, unknown> | null;
}

/** What a monitor counts of a request span: its response status and its rejection. */
const rejectionOf = (span: ExportedSpan | undefined) => ({
  status: span?.attributes['http.response.status_code'],
  type: span?.attributes['rejection.type'],
  rejectionStatus: span?.attributes['rejection.status'],
  reason: span?.attributes['rejection.reason'],
});

/** Who a monitor counts a request span's caller as: the proof it verified, else the one it presented, else a known browser. */
const callerAttributesOf = (span: ExportedSpan | undefined) => ({
  proof: span?.attributes['proof.type'],
  presented: span?.attributes['proof.presented'],
  knownBrowser: span?.attributes['request.known_browser'],
});

/** The reason a rejection's span records, for each error a route throws: a lower snake case word of at most 64 characters, or none. */
const reasons: [string, () => AppError, string | undefined][] = [
  ['a word of its meta', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'own_account' } }), 'own_account'],
  ['64 characters', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'a'.repeat(64) } }), 'a'.repeat(64)],
  ['65 characters', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'a'.repeat(65) } }), undefined],
  ['free text', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'The update does not decode' } }), undefined],
  ['an address', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'jan@example.com' } }), undefined],
  ['an id', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: '019a8f2c-7d41-7a3b-9c12-5e6f7a8b9c0d' } }), undefined],
  ['a word with capitals', () => new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'Role_Exceeds' } }), undefined],
  ['a forbidden tenant', () => new AppError(403, 'forbidden', 'warn', { meta: { resource: 'tenant' } }), 'tenant'],
  ['a forbidden user', () => new AppError(403, 'forbidden', 'warn', { entityType: 'user' }), 'people'],
  [
    'a forbidden row whose reason is free text',
    () => new AppError(403, 'forbidden', 'warn', { entityType: 'attachment', meta: { reason: 'Organization does not match the entity' } }),
    'row',
  ],
  ['a bare forbidden', () => new AppError(403, 'forbidden', 'warn'), undefined],
  ['another type about a row', () => new AppError(404, 'not_found', 'warn', { entityType: 'attachment' }), undefined],
];

/**
 * A monitor counts rejections from request spans: a rejected request's span records the error's type, its status (also
 * behind a redirect) and why. The response to a key that was once valid is that of an unknown one; only the span tells them apart.
 */
describe('rejections on request spans', async () => {
  const exported: ExportedSpan[] = [];
  const otel = createOtelSDK({ service: { name: 'test-api' }, traceExporter: collectingExporter(exported) });
  otel.start();
  const { apiApp } = await import('#/routes');
  const { csrfCheck, instrumentRequest } = await import('#/middlewares/request-middlewares');
  const { appErrorHandler } = await import('#/lib/error-handler');
  // The real limiter on this app alone: every route of `apiApp` keeps the one that passes every request.
  const { rateLimiter } = await vi.importActual<typeof import('#/middlewares/rate-limiter/core')>('#/middlewares/rate-limiter/core');

  /** Routes behind the request's span, the CSRF check and the error handler, each responding as the app's routes do. */
  const probe = new Hono<Env>();
  probe.onError(appErrorHandler);
  probe.use('*', instrumentRequest, csrfCheck);
  probe.post('/form', () => {
    throw new HTTPException(403);
  });
  probe.post('/limited', rateLimiter('limit', 'rejectionProbe', ['ip'], { limits: { points: 1, duration: 60 } }), (ctx) => ctx.body(null, 204));
  probe.get('/navigate', () => {
    throw new AppError(403, 'forbidden', 'warn', { entityType: 'user', willRedirect: true });
  });
  probe.get('/fine', (ctx) => ctx.body(null, 204));
  probe.get('/signed-out', () => {
    throw new AppError(401, 'unauthorized', 'warn');
  });
  probe.get('/broken', () => {
    throw new Error('broken');
  });
  probe.get('/server-error', () => {
    throw new AppError(500, 'server_error', 'error');
  });
  probe.get('/unavailable', () => {
    throw new AppError(503, 'service_unavailable', 'warn');
  });
  probe.get('/rejected-at-error', () => {
    throw new AppError(409, 'resource_already_exists', 'error');
  });
  for (const [index, [, error]] of reasons.entries())
    probe.get(`/reason-${index}`, () => {
      throw error();
    });
  // An error handler that responds to a crash with a redirect, as `appErrorHandler` does for a navigation outside tests.
  const redirecting = new Hono<Env>();
  redirecting.onError((_error, ctx) => ctx.redirect('/error', 302));
  redirecting.use('*', instrumentRequest);
  redirecting.get('/crash', () => {
    throw new Error('crashed behind a redirect');
  });
  // A dispatch into the app from inside a request's span, as an MCP tool call makes, of a rejected form post.
  probe.get('/outer', async (ctx) => {
    await apiApp.request('/auth/sign-out', formPost(cookie, 'https://evil.example'));
    return ctx.body(null, 204);
  });

  const errorLines = vi.spyOn(log, 'error');
  // Read before the first test: every test starts with cleared mocks.
  let errorLineMetas: Parameters<typeof log.error>[1][] = [];
  const responses: Record<string, CapturedResponse> = {};
  let cookie = '';
  const read = async (name: string, response: Response) => {
    responses[name] = {
      status: response.status,
      headers: response.headers,
      body: (await response.json().catch(() => null)) as CapturedResponse['body'],
    };
  };
  const formPost = (sessionCookie: string, origin: string) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: sessionCookie, Origin: origin },
    body: '',
  });
  const spanOf = (name: string) => {
    const id = responses[name]?.headers.get('X-Request-Id');
    return exported.find((span) => span.kind === SpanKind.SERVER && [span.attributes['http.response.header.x-request-id']].flat().includes(id));
  };
  const probeSpan = (name: string) => exported.find((span) => span.name === name);

  beforeAll(async () => {
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(org.id, 'rejection-admin', adminRole);
    const [revoked, expired, live] = [
      await serviceAccountWithKey(org, admin.sessionCookie),
      await serviceAccountWithKey(org, admin.sessionCookie),
      await serviceAccountWithKey(org, admin.sessionCookie),
    ];
    await db.update(apiKeysTable).set({ revokedAt: new Date().toISOString() }).where(eq(apiKeysTable.id, revoked.keyId));
    await db
      .update(apiKeysTable)
      .set({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(apiKeysTable.id, expired.keyId));

    const attachments = (organizationId: string, key: string) =>
      apiApp.request(`/organizations/${organizationId}/attachments`, { headers: bearerHeaders(key) });
    await read('revoked', await attachments(org.id, revoked.clientSecret));
    await read('expired', await attachments(org.id, expired.clientSecret));
    await read('unknown', await attachments(org.id, generateApiKey().key));
    // A scanner's made-up values: a key whose checksum fails, and a JWT no issuer of this app signed
    const key = generateApiKey().key;
    await read('made-up key', await attachments(org.id, `${key.slice(0, -1)}${key.endsWith('a') ? 'b' : 'a'}`));
    await read('made-up token', await attachments(org.id, 'eyJhbGciOiJub25lIn0.eyJpc3MiOiJodHRwczovL2V2aWwuZXhhbXBsZSJ9.x'));
    await read('foreign', await attachments((await createTestOrganization()).id, live.clientSecret));

    cookie = (await insertTestSession(await createTestUser('rejection-spans@security-test.com'))).cookie;
    await read('csrf', await apiApp.request('/auth/sign-out', formPost(cookie, 'https://evil.example')));
    await read('downstream', await probe.request('/form', formPost(cookie, appConfig.frontendUrl)));

    const ip = {
      headers: { ...defaultHeaders, 'x-forwarded-for': `198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}` },
    };
    await read('limited first', await probe.request('/limited', { method: 'POST', ...ip }));
    await read('limited', await probe.request('/limited', { method: 'POST', ...ip }));

    await read('navigate', await probe.request('/navigate'));
    await read('signed out', await probe.request('/signed-out', { headers: { Cookie: authCookie('device-id', 'device-rejection-spans') } }));
    await read('fine', await probe.request('/fine'));
    await read('broken', await probe.request('/broken'));
    await read('server error', await probe.request('/server-error'));
    await read('unavailable', await probe.request('/unavailable'));
    await read('rejected at error', await probe.request('/rejected-at-error'));
    for (const index of reasons.keys()) await read(`reason ${index}`, await probe.request(`/reason-${index}`));
    await read('outer', await probe.request('/outer'));
    await read('redirected crash', await redirecting.request('/crash'));
    const oauth = await startTestOauthServer();
    vi.spyOn(oauth.provider, 'interactionDetails').mockRejectedValue(new Error('broken interaction'));
    await read('oauth crash', await fetch(`${oauth.issuer}/interaction/x/details`));
    await oauth.close();
    errorLineMetas = errorLines.mock.calls.map(([, meta]) => meta);
    await otel.shutdown();
  }, 60_000);

  afterAll(async () => {
    await clearSecurityTestData();
  });

  it('records a CSRF rejection as csrf, and must not take a 403 further down the chain for one', () => {
    expect(responses.csrf.status).toBe(403);
    expect(rejectionOf(spanOf('csrf'))).toEqual({ status: 403, type: 'forbidden', rejectionStatus: 403, reason: 'csrf' });
    expect(responses.downstream.status).toBe(403);
    expect(rejectionOf(probeSpan('POST /form'))).toEqual({ status: 403, type: 'forbidden', rejectionStatus: 403, reason: undefined });
  });

  it("records a 403 of the tenant's guard by its subject", () => {
    expect(rejectionOf(spanOf('foreign'))).toEqual({ status: 403, type: 'forbidden', rejectionStatus: 403, reason: 'tenant' });
  });

  it('tells a revoked key from an expired one on the span alone: the response is that of an unknown key', () => {
    expect(rejectionOf(spanOf('revoked'))).toEqual({ status: 401, type: 'unauthorized', rejectionStatus: 401, reason: 'revoked_api_key' });
    expect(rejectionOf(spanOf('expired'))).toEqual({ status: 401, type: 'unauthorized', rejectionStatus: 401, reason: 'expired_api_key' });
    expect(rejectionOf(spanOf('unknown'))).toEqual({ status: 401, type: 'unauthorized', rejectionStatus: 401, reason: 'invalid_api_key' });

    const seen = ({ status, headers, body }: CapturedResponse) => {
      const { instance: _instance, timestamp: _timestamp, ...rest } = body ?? {};
      return { status, challenge: headers.get('WWW-Authenticate'), body: rest };
    };
    expect(seen(responses.unknown)).toMatchObject({ status: 401, body: { type: 'unauthorized', reason: 'invalid_api_key' } });
    expect(seen(responses.unknown).challenge).toContain('invalid_api_key');
    expect(seen(responses.revoked)).toEqual(seen(responses.unknown));
    expect(seen(responses.expired)).toEqual(seen(responses.unknown));
  });

  it('records the kind of proof a request presented that failed, and none beside a verified proof', () => {
    for (const name of ['revoked', 'expired', 'unknown'])
      expect(callerAttributesOf(spanOf(name)), name).toEqual({ proof: undefined, presented: 'api_key', knownBrowser: undefined });
    expect(callerAttributesOf(spanOf('foreign'))).toEqual({ proof: 'api_key', presented: undefined, knownBrowser: undefined });
  });

  it('records no proof a scanner made up: a key whose checksum fails, a token of no issuer of this app', () => {
    for (const name of ['made-up key', 'made-up token']) {
      expect(responses[name]?.status, name).toBe(401);
      expect(callerAttributesOf(spanOf(name)), name).toEqual({ proof: undefined, presented: undefined, knownBrowser: undefined });
    }
  });

  it('records a browser with the sealed device cookie of an earlier sign-in as known, and nothing of the cookie', () => {
    expect(responses['signed out'].status).toBe(401);
    const span = probeSpan('GET /signed-out');
    expect(callerAttributesOf(span)).toEqual({ proof: undefined, presented: undefined, knownBrowser: true });
    expect(JSON.stringify(span?.attributes)).not.toContain('device-rejection-spans');
  });

  it("records a 429 by its limiter's key in lower snake case", () => {
    expect([responses['limited first'].status, responses.limited.status]).toEqual([204, 429]);
    expect(exported.filter((span) => span.name === 'POST /limited').map(rejectionOf)).toEqual([
      { status: 204, type: undefined, rejectionStatus: undefined, reason: undefined },
      { status: 429, type: 'too_many_requests', rejectionStatus: 429, reason: 'rejection_probe' },
    ]);
  });

  it("records the error's own status for a rejected navigation behind a redirect", () => {
    expect(responses.navigate.status).toBe(302);
    expect(rejectionOf(probeSpan('GET /navigate'))).toEqual({ status: 302, type: 'forbidden', rejectionStatus: 403, reason: 'people' });
  });

  it('records no rejection for a response below 400 or for a crash, which records its exception', () => {
    expect([responses.fine.status, responses.broken.status, responses['server error'].status]).toEqual([204, 500, 500]);
    for (const name of ['GET /fine', 'GET /broken', 'GET /server-error']) {
      const attributes = Object.keys(probeSpan(name)?.attributes ?? {});
      expect(
        attributes.filter((key) => key.startsWith('rejection.')),
        name,
      ).toEqual([]);
    }
    for (const name of ['GET /broken', 'GET /server-error'])
      expect(
        probeSpan(name)?.events.map((event) => event.name),
        name,
      ).toEqual(['exception']);
  });

  it('records the exception of a crash behind a redirect, as of one with a 500', () => {
    expect(responses['redirected crash'].status).toBe(302);
    const span = probeSpan('GET /crash');
    expect(span?.events.map((event) => event.name)).toEqual(['exception']);
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  });

  it('records the exception of a 500 on an OAuth interaction route on its server span', () => {
    expect(responses['oauth crash'].status).toBe(500);
    const span = probeSpan('GET /oauth/interaction/:uid/details');
    expect(span?.kind).toBe(SpanKind.SERVER);
    expect(span?.events.map((event) => event.name)).toEqual(['exception']);
  });

  it('marks the log line of a crash its span records, and never that of a rejection logged at error, which opens an issue of its own', () => {
    const lineOf = (path: string) => errorLineMetas.find((meta) => meta?.path === path);
    expect(lineOf('/broken')).toMatchObject({ spanHoldsException: true });
    expect(responses['rejected at error'].status).toBe(409);
    expect(lineOf('/rejected-at-error')).toMatchObject({ type: 'resource_already_exists' });
    expect(lineOf('/rejected-at-error')).not.toHaveProperty('spanHoldsException');
  });

  it('records a 5xx of a type the code chose as a rejection, which records no exception', () => {
    expect(responses.unavailable.status).toBe(503);
    const span = probeSpan('GET /unavailable');
    expect(rejectionOf(span)).toEqual({ status: 503, type: 'service_unavailable', rejectionStatus: 503, reason: undefined });
    expect(span?.events).toEqual([]);
  });

  it.each(reasons.map(([name, , reason], index) => [name, index, reason] as const))('records the reason of %s', (_name, index, reason) => {
    const span = probeSpan(`GET /reason-${index}`);
    expect(span?.attributes['rejection.type']).toBeDefined();
    expect(rejectionOf(span).reason).toBe(reason);
  });

  it("records a dispatch's rejection on its internal span, and on the request's server span its own response alone", () => {
    const traceId = probeSpan('GET /outer')?.spanContext().traceId;
    const spans = exported.filter((span) => span.spanContext().traceId === traceId);
    expect(spans.map((span) => [span.kind, rejectionOf(span)])).toEqual([
      [SpanKind.INTERNAL, { status: 403, type: 'forbidden', rejectionStatus: 403, reason: 'csrf' }],
      [SpanKind.SERVER, { status: 204, type: undefined, rejectionStatus: undefined, reason: undefined }],
    ]);
  });
});
