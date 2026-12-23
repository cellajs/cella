// review:unreviewed

import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { appConfig } from 'shared';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb as db } from '#/db/db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { mintApiKey } from '#/modules/service-accounts/helpers/api-key';
import { log } from '#/utils/logger';
import { adminRole, collectingExporter, defaultHeaders, type ExportedSpan } from './fixtures';
import { authCookie, createTestOrganization, createTestUser, insertTestSession } from './helpers';
import { bearerHeaders, serviceAccountWithKey } from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';
import { createAppClient } from './test-client';

interface Answer {
  status: number;
  headers: Headers;
  body: Record<string, unknown> | null;
}

/** What a monitor counts of a request span: its response status and its rejection. */
const refusalOf = (span: ExportedSpan | undefined) => ({
  status: span?.attributes['http.response.status_code'],
  type: span?.attributes['refusal.type'],
  refusalStatus: span?.attributes['refusal.status'],
  reason: span?.attributes['refusal.reason'],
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
  const { baseApp } = await import('#/routes');
  const { csrfCheck, instrumentRequest } = await import('#/middlewares/app');
  const { appErrorHandler } = await import('#/lib/error');
  // The real limiter on this app alone: every route of `baseApp` keeps the one that passes every request.
  const { rateLimiter } = await vi.importActual<typeof import('#/middlewares/rate-limiter/core')>('#/middlewares/rate-limiter/core');

  /** Routes behind the request's span, the CSRF check and the error handler, each responding as the app's routes do. */
  const probe = new Hono<Env>();
  probe.onError(appErrorHandler);
  probe.use('*', instrumentRequest, csrfCheck);
  probe.post('/form', () => {
    throw new HTTPException(403);
  });
  probe.post('/limited', rateLimiter('limit', 'refusalProbe', ['ip'], { limits: { points: 1, duration: 60 } }), (ctx) => ctx.body(null, 204));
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
  probe.get('/refused-at-error', () => {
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
    await baseApp.request('/auth/sign-out', formPost(cookie, 'https://evil.example'));
    return ctx.body(null, 204);
  });

  const errorLines = vi.spyOn(log, 'error');
  // Read before the first test: every test starts with cleared mocks.
  let errorLineMetas: Parameters<typeof log.error>[1][] = [];
  const answers: Record<string, Answer> = {};
  let cookie = '';
  const read = async (name: string, response: Response) => {
    answers[name] = { status: response.status, headers: response.headers, body: (await response.json().catch(() => null)) as Answer['body'] };
  };
  const formPost = (sessionCookie: string, origin: string) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: sessionCookie, Origin: origin },
    body: '',
  });
  const spanOf = (name: string) => {
    const id = answers[name]?.headers.get('X-Request-Id');
    return exported.find((span) => span.kind === SpanKind.SERVER && [span.attributes['http.response.header.x-request-id']].flat().includes(id));
  };
  const probeSpan = (name: string) => exported.find((span) => span.name === name);

  beforeAll(async () => {
    const call = await createAppClient();
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(call, org.tenantId, org.id, 'refusal-admin', adminRole);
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

    const attachments = (tenantId: string, key: string) =>
      baseApp.request(`/tenants/${tenantId}/organizations/${org.id}/attachments`, { headers: bearerHeaders(key) });
    await read('revoked', await attachments(org.tenantId, revoked.clientSecret));
    await read('expired', await attachments(org.tenantId, expired.clientSecret));
    await read('unknown', await attachments(org.tenantId, mintApiKey().key));
    // A scanner's made-up values: a key whose checksum fails, and a JWT no issuer of this app signed
    const key = mintApiKey().key;
    await read('made-up key', await attachments(org.tenantId, `${key.slice(0, -1)}${key.endsWith('a') ? 'b' : 'a'}`));
    await read('made-up token', await attachments(org.tenantId, 'eyJhbGciOiJub25lIn0.eyJpc3MiOiJodHRwczovL2V2aWwuZXhhbXBsZSJ9.x'));
    await read('foreign', await attachments('other01', live.clientSecret));

    cookie = (await insertTestSession(await createTestUser('refusal-spans@security-test.com'))).cookie;
    await read('csrf', await baseApp.request('/auth/sign-out', formPost(cookie, 'https://evil.example')));
    await read('downstream', await probe.request('/form', formPost(cookie, appConfig.frontendUrl)));

    const ip = {
      headers: { ...defaultHeaders, 'x-forwarded-for': `198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}` },
    };
    await read('limited first', await probe.request('/limited', { method: 'POST', ...ip }));
    await read('limited', await probe.request('/limited', { method: 'POST', ...ip }));

    await read('navigate', await probe.request('/navigate'));
    await read('signed out', await probe.request('/signed-out', { headers: { Cookie: authCookie('device-id', 'device-refusal-spans') } }));
    await read('fine', await probe.request('/fine'));
    await read('broken', await probe.request('/broken'));
    await read('server error', await probe.request('/server-error'));
    await read('unavailable', await probe.request('/unavailable'));
    await read('refused at error', await probe.request('/refused-at-error'));
    for (const index of reasons.keys()) await read(`reason ${index}`, await probe.request(`/reason-${index}`));
    await read('outer', await probe.request('/outer'));
    await read('redirected crash', await redirecting.request('/crash'));
    errorLineMetas = errorLines.mock.calls.map(([, meta]) => meta);
    await otel.shutdown();
  }, 60_000);

  afterAll(async () => {
    await clearSecurityTestData();
  });

  it('records a CSRF rejection as csrf, and must not take a 403 further down the chain for one', () => {
    expect(answers.csrf.status).toBe(403);
    expect(refusalOf(spanOf('csrf'))).toEqual({ status: 403, type: 'forbidden', refusalStatus: 403, reason: 'csrf' });
    expect(answers.downstream.status).toBe(403);
    expect(refusalOf(probeSpan('POST /form'))).toEqual({ status: 403, type: 'forbidden', refusalStatus: 403, reason: undefined });
  });

  it("records a 403 of the tenant's guard by its subject", () => {
    expect(refusalOf(spanOf('foreign'))).toEqual({ status: 403, type: 'forbidden', refusalStatus: 403, reason: 'tenant' });
  });

  it('tells a revoked key from an expired one on the span alone: the response is that of an unknown key', () => {
    expect(refusalOf(spanOf('revoked'))).toEqual({ status: 401, type: 'unauthorized', refusalStatus: 401, reason: 'revoked_api_key' });
    expect(refusalOf(spanOf('expired'))).toEqual({ status: 401, type: 'unauthorized', refusalStatus: 401, reason: 'expired_api_key' });
    expect(refusalOf(spanOf('unknown'))).toEqual({ status: 401, type: 'unauthorized', refusalStatus: 401, reason: 'invalid_api_key' });

    const seen = ({ status, headers, body }: Answer) => {
      const { instance: _instance, timestamp: _timestamp, ...rest } = body ?? {};
      return { status, challenge: headers.get('WWW-Authenticate'), body: rest };
    };
    expect(seen(answers.unknown)).toMatchObject({ status: 401, body: { type: 'unauthorized', reason: 'invalid_api_key' } });
    expect(seen(answers.unknown).challenge).toContain('invalid_api_key');
    expect(seen(answers.revoked)).toEqual(seen(answers.unknown));
    expect(seen(answers.expired)).toEqual(seen(answers.unknown));
  });

  it('records the kind of proof a request presented that failed, and none beside a verified proof', () => {
    for (const name of ['revoked', 'expired', 'unknown'])
      expect(callerAttributesOf(spanOf(name)), name).toEqual({ proof: undefined, presented: 'api_key', knownBrowser: undefined });
    expect(callerAttributesOf(spanOf('foreign'))).toEqual({ proof: 'api_key', presented: undefined, knownBrowser: undefined });
  });

  it('records no proof a scanner made up: a key whose checksum fails, a token of no issuer of this app', () => {
    for (const name of ['made-up key', 'made-up token']) {
      expect(answers[name]?.status, name).toBe(401);
      expect(callerAttributesOf(spanOf(name)), name).toEqual({ proof: undefined, presented: undefined, knownBrowser: undefined });
    }
  });

  it('records a browser with the sealed device cookie of an earlier sign-in as known, and nothing of the cookie', () => {
    expect(answers['signed out'].status).toBe(401);
    const span = probeSpan('GET /signed-out');
    expect(callerAttributesOf(span)).toEqual({ proof: undefined, presented: undefined, knownBrowser: true });
    expect(JSON.stringify(span?.attributes)).not.toContain('device-refusal-spans');
  });

  it("records a 429 by its limiter's key in lower snake case", () => {
    expect([answers['limited first'].status, answers.limited.status]).toEqual([204, 429]);
    expect(exported.filter((span) => span.name === 'POST /limited').map(refusalOf)).toEqual([
      { status: 204, type: undefined, refusalStatus: undefined, reason: undefined },
      { status: 429, type: 'too_many_requests', refusalStatus: 429, reason: 'refusal_probe' },
    ]);
  });

  it("records the error's own status for a rejected navigation behind a redirect", () => {
    expect(answers.navigate.status).toBe(302);
    expect(refusalOf(probeSpan('GET /navigate'))).toEqual({ status: 302, type: 'forbidden', refusalStatus: 403, reason: 'people' });
  });

  it('records no rejection for a response below 400 or for a crash, which records its exception', () => {
    expect([answers.fine.status, answers.broken.status, answers['server error'].status]).toEqual([204, 500, 500]);
    for (const name of ['GET /fine', 'GET /broken', 'GET /server-error']) {
      const attributes = Object.keys(probeSpan(name)?.attributes ?? {});
      expect(
        attributes.filter((key) => key.startsWith('refusal.')),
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
    expect(answers['redirected crash'].status).toBe(302);
    const span = probeSpan('GET /crash');
    expect(span?.events.map((event) => event.name)).toEqual(['exception']);
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  });

  it('marks the log line of a crash its span records, and never that of a rejection logged at error, which opens an issue of its own', () => {
    const lineOf = (path: string) => errorLineMetas.find((meta) => meta?.path === path);
    expect(lineOf('/broken')).toMatchObject({ spanHoldsException: true });
    expect(answers['refused at error'].status).toBe(409);
    expect(lineOf('/refused-at-error')).toMatchObject({ type: 'resource_already_exists' });
    expect(lineOf('/refused-at-error')).not.toHaveProperty('spanHoldsException');
  });

  it('records a 5xx of a type the code chose as a rejection, which records no exception', () => {
    expect(answers.unavailable.status).toBe(503);
    const span = probeSpan('GET /unavailable');
    expect(refusalOf(span)).toEqual({ status: 503, type: 'service_unavailable', refusalStatus: 503, reason: undefined });
    expect(span?.events).toEqual([]);
  });

  it.each(reasons.map(([name, , reason], index) => [name, index, reason] as const))('records the reason of %s', (_name, index, reason) => {
    const span = probeSpan(`GET /reason-${index}`);
    expect(span?.attributes['refusal.type']).toBeDefined();
    expect(refusalOf(span).reason).toBe(reason);
  });

  it("gives a dispatch's internal span no rejection, and the request's server span its own response alone", () => {
    const traceId = probeSpan('GET /outer')?.spanContext().traceId;
    const spans = exported.filter((span) => span.spanContext().traceId === traceId);
    expect(spans.map((span) => [span.kind, refusalOf(span)])).toEqual([
      [SpanKind.INTERNAL, { status: 403, type: undefined, refusalStatus: undefined, reason: undefined }],
      [SpanKind.SERVER, { status: 204, type: undefined, refusalStatus: undefined, reason: undefined }],
    ]);
  });
});
