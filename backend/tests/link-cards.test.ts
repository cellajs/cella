// review:unreviewed

import { resolveLinkCard } from 'sdk';
import { appConfig } from 'shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GuardedTransport, guardedFetch, type ResolvedAddress } from '#/lib/guarded-fetch';
import { log } from '#/utils/logger';
import { defaultHeaders, overrideConfig } from './fixtures';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './security/helpers';
import { createAppClient } from './test-client';

vi.unmock('#/middlewares/rate-limiter/core');

overrideConfig(appConfig.has, { linkCards: true });

const { guardedFetch: realGuardedFetch } = await vi.importActual<typeof import('#/lib/guarded-fetch')>('#/lib/guarded-fetch');

const publicAddress: ResolvedAddress = { address: '93.184.215.14', family: 4 };
const privateAddress: ResolvedAddress = { address: '10.0.0.5', family: 4 };

const html = (head: string) => new Response(`<html><head>${head}</head><body></body></html>`, { headers: { 'Content-Type': 'text/html' } });
/** A page that never ends: its head opens and padding follows for as long as anyone reads. */
const endless = () => {
  const encoder = new TextEncoder();
  let opened = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(
        encoder.encode(opened ? '<!-- padding -->'.repeat(4096) : '<html><head><title>Endless</title><meta name="description" content="Padding">'),
      );
      opened = true;
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/html' } });
};

/** The sites a test serves: the real guarded fetch runs, with its caps, over a fake network of public hosts. */
let site: Record<string, () => Response> = {};
const transport = vi.fn<GuardedTransport>(async ({ url }) => site[url.href]?.() ?? new Response('Not found', { status: 404 }));
const resolve = async (hostname: string) => [hostname === 'internal.example' ? privateAddress : publicAddress];

describe('Link cards', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  let path: { tenantId: string; organizationId: string };
  let headers: Record<string, string>;

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'link-cards');
    path = { tenantId: tenant.tenantId, organizationId: tenant.organization.id };
    headers = { ...defaultHeaders, Cookie: tenant.sessionCookie };
  });

  beforeEach(() => {
    site = {};
    vi.mocked(guardedFetch).mockImplementation((url, init) => realGuardedFetch(url, { ...init, resolve, transport }));
  });

  afterAll(async () => {
    vi.mocked(guardedFetch).mockImplementation(realGuardedFetch);
    await clearSecurityTestData();
  });

  it('refuses a URL with sign-in details, a non-public address or another port before fetching anything', async () => {
    for (const url of [
      'https://user:secret@example.org/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://[::ffff:127.0.0.1]/',
      'https://169.254.169.254/latest/meta-data/',
      'https://example.org:8080/',
      'http://example.org/',
    ]) {
      const { response } = await call(resolveLinkCard, { path, body: { url }, headers });
      expect(response.status, url).toBe(400);
    }
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it('must not let a member of another organization fetch through it', async () => {
    const other = await createTestTenant(call, 'link-cards-other');
    site['https://example.org/'] = () => html('<title>Example</title>');

    const { response } = await call(resolveLinkCard, {
      path,
      body: { url: 'https://example.org/' },
      headers: { ...defaultHeaders, Cookie: other.sessionCookie },
    });

    expect(response.status).toBe(403);
    expect(transport).not.toHaveBeenCalled();
  });

  it('fetches a page once for ten members asking at the same time', async () => {
    site['https://example.org/shared'] = () => html('<title>Shared</title>');

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => call(resolveLinkCard, { path, body: { url: 'https://example.org/shared#part' }, headers })),
    );

    expect(responses.map(({ response }) => response.status)).toEqual(Array(10).fill(200));
    expect(transport.mock.calls.filter(([request]) => request.url.href === 'https://example.org/shared')).toHaveLength(1);
  });

  it("must not serve one tenant's resolve from another tenant's cache", async () => {
    const other = await createTestTenant(call, 'link-cards-cache');
    site['https://example.org/deal-room'] = () => html('<title>Deal room</title>');
    const fetches = () => transport.mock.calls.filter(([request]) => request.url.href === 'https://example.org/deal-room').length;
    const resolveAs = (as: TestTenant) =>
      call(resolveLinkCard, {
        path: { tenantId: as.tenantId, organizationId: as.organization.id },
        body: { url: 'https://example.org/deal-room' },
        headers: { ...defaultHeaders, Cookie: as.sessionCookie },
      });

    expect((await resolveAs(tenant)).response.status).toBe(200);
    expect(fetches()).toBe(1);
    // Positive control: the tenant's own second ask is a cache hit.
    expect((await resolveAs(tenant)).response.status).toBe(200);
    expect(fetches()).toBe(1);

    expect((await resolveAs(other)).response.status).toBe(200);
    expect(fetches()).toBe(2);
  });

  it("reads a page's head that ends past 1 MB", async () => {
    // A video site's tags follow about 800 KB of inline script.
    site['https://example.org/video'] = () =>
      html(`<script>${'x'.repeat(1024 * 1024)}</script><meta property="og:title" content="Late title"><meta name="description" content="Late">`);

    const { response, data } = await call(resolveLinkCard, { path, body: { url: 'https://example.org/video' }, headers });

    expect(response.status).toBe(200);
    expect(data).toMatchObject({ title: 'Late title' });
  });

  it('stops reading a page that never ends', async () => {
    site['https://example.org/endless'] = endless;

    const { response, data } = await call(resolveLinkCard, { path, body: { url: 'https://example.org/endless' }, headers });

    expect(response.status).toBe(200);
    expect(data).toMatchObject({ title: 'Endless' });
  });

  it.each([
    { name: 'its own site', player: 'https://www.example.org/embed/1', kept: true },
    { name: 'a host below its own', player: 'https://player.example.org/video/1', kept: true },
    { name: 'another site', player: 'https://login.example.net/embed/1', kept: false },
    { name: 'a site ending in its name', player: 'https://evilexample.org/embed/1', kept: false },
    { name: 'plain HTTP', player: 'http://www.example.org/embed/1', kept: false },
  ])('keeps the player a video page declares on $name only when it is HTTPS on that site', async ({ player, kept }) => {
    const url = `https://www.example.org/watch/${encodeURIComponent(player)}`;
    site[url] = () =>
      html(
        `<meta property="og:type" content="video.other"><meta property="og:video:type" content="text/html"><meta property="og:video:url" content="${player}">`,
      );

    const { data } = await call(resolveLinkCard, { path, body: { url }, headers });

    expect(data).toMatchObject({ card: { kind: 'video', playerUrl: kept ? player : null } });
  });

  // What a card takes from a response: a sign-in gives a signIn card, a short link gives where it ends, and a title must say more than the site.
  const described = '<meta name="description" content="A page">';
  const start = 'https://example.org/start';
  it.each([
    { name: 'a 401', respond: () => new Response('', { status: 401 }), expected: { title: '', card: { kind: 'signIn', url: start } } },
    { name: 'a 403', respond: () => html('<title>Forbidden</title>'), status: 403, expected: { title: '', card: { kind: 'signIn' } } },
    {
      name: 'a redirect to a sign-in on another site',
      respond: () => new Response(null, { status: 302, headers: { Location: 'https://accounts.example.net/signin' } }),
      expected: { title: '', card: { kind: 'signIn', url: start } },
    },
    {
      name: 'a short link to a page on another site',
      respond: () => new Response(null, { status: 302, headers: { Location: 'https://www.example.net/watch?v=1' } }),
      expected: { title: 'A talk', card: { kind: 'video', url: 'https://www.example.net/watch?v=1', playerUrl: 'https://www.example.net/embed/1' } },
    },
    {
      name: 'a redirect within the site',
      respond: () => new Response(null, { status: 302, headers: { Location: 'https://example.org/launcher' } }),
      expected: { title: 'Launcher', card: { kind: 'page', url: start } },
    },
    { name: 'a title of only the site name', respond: () => html(`<title>- Example</title>${described}`), expected: { title: '' } },
    { name: 'a title without a picture or description', respond: () => html('<title>Client Challenge</title>'), expected: { title: '' } },
    {
      name: 'a described page',
      respond: () => html(`<title>Lab sheet</title>${described}`),
      expected: { title: 'Lab sheet', card: { kind: 'page' } },
    },
  ])('reads $name as the card the rule gives', async ({ name, respond, status, expected }) => {
    // A member of its own: the cases together pass the request limit of one member.
    const member = await createOrgUser(call, tenant.tenantId, tenant.organization.id, `link-cards-${name.replace(/\W+/g, '-')}`);
    site[start] = status ? () => new Response(respond().body, { status }) : respond;
    site['https://accounts.example.net/signin'] = () => html('<title>Sign in</title>');
    site['https://example.org/launcher'] = () => html(`<title>Launcher</title>${described}`);
    site['https://www.example.net/watch?v=1'] = () =>
      html(
        `<title>A talk</title>${described}<meta property="og:type" content="video.other"><meta property="og:video:type" content="text/html"><meta property="og:video:url" content="https://www.example.net/embed/1">`,
      );

    const memberHeaders = { ...defaultHeaders, Cookie: member.sessionCookie };
    const { data } = await call(resolveLinkCard, { path, body: { url: start, refresh: true }, headers: memberHeaders });

    expect(data).toMatchObject(expected);
  });

  it('responds 429 at the 31st request of a member in a minute', async () => {
    const member = await createOrgUser(call, tenant.tenantId, tenant.organization.id, 'link-cards-pace');
    const memberHeaders = { ...defaultHeaders, Cookie: member.sessionCookie };
    site['https://example.org/paced'] = () => html('<title>Paced</title>');
    const ask = () => call(resolveLinkCard, { path, body: { url: 'https://example.org/paced' }, headers: memberHeaders });

    for (let request = 1; request <= 30; request++) expect((await ask()).response.status, `request ${request}`).toBe(200);

    expect((await ask()).response.status).toBe(429);
  });

  it('never names the URL in a log line or an error body', async () => {
    const logged = (['info', 'warn', 'error'] as const).map((severity) => vi.spyOn(log, severity));
    site['https://example.org/hidden-marker-redirect'] = () =>
      new Response(null, { status: 302, headers: { Location: 'https://internal.example/' } });

    const missing = await call(resolveLinkCard, { path, body: { url: 'https://example.org/hidden-marker-missing' }, headers });
    const refused = await call(resolveLinkCard, { path, body: { url: 'https://example.org/hidden-marker-redirect' }, headers });

    expect(missing.error).toMatchObject({ type: 'link_card_unavailable', reason: 'status_404' });
    expect(refused.error).toMatchObject({ type: 'outbound_request_refused', reason: 'address' });
    const written = JSON.stringify([missing.error, refused.error, ...logged.map((spy) => spy.mock.calls)]);
    expect(written).not.toContain('hidden-marker');
  });
});
