import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq } from 'drizzle-orm';
import type Provider from 'oidc-provider';
import { type CreateServiceAccountData, createServiceAccount } from 'sdk';
import { embeddedHandoffKey, embeddedSessionHeader } from 'shared/utils/embedded-session';
import { expect, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { type GuardedResponse, guardedFetch } from '#/lib/guarded-fetch';
import { authCookieName } from '#/modules/auth/core';
import { ensureSigningKeys } from '#/modules/oauth-server/keystore';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { createProvider } from '#/modules/oauth-server/provider';
import { createOauthListener } from '#/modules/oauth-server/server';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { adminRole, defaultHeaders, memberRole } from './fixtures';
import { CookieJar } from './helpers';
import { createAppClient } from './test-client';

export const { guardedFetch: realGuardedFetch } = await vi.importActual<typeof import('#/lib/guarded-fetch')>('#/lib/guarded-fetch');

type ServiceAccountBody = NonNullable<CreateServiceAccountData['body']>;
export type KeyScopes = NonNullable<ServiceAccountBody['apiKey']>['scopes'];
type OrgPath = { id: string; tenantId: string };

/** A machine caller's headers: a bearer API key or access token, and neither Origin nor cookie, as a server sends. */
export const bearerHeaders = (token: string) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });

/**
 * A service account created in `org` by its admin through the route, with one live secret key; the key doubles as the
 * account's client secret at the token endpoint. `role` defaults to the organization's most privileged role.
 */
export async function serviceAccountWithKey(
  org: OrgPath,
  adminCookie: string,
  { role = adminRole, scopes = 'all' }: { role?: ServiceAccountBody['role']; scopes?: KeyScopes } = {},
) {
  const call = await createAppClient();
  const { data, response } = await call(createServiceAccount, {
    path: { tenantId: org.tenantId, organizationId: org.id },
    body: { name: 'Sync bot', role, apiKey: { name: 'key', scopes } },
    headers: { ...defaultHeaders, Cookie: adminCookie },
  });
  expect(response.status).toBe(201);
  const created = data as { serviceAccount: { id: string }; apiKey: { id: string; secret: string } };
  return { clientId: created.serviceAccount.id, clientSecret: created.apiKey.secret, keyId: created.apiKey.id };
}

/** Registers an OAuth app deployment-wide; registering it again keeps the first row. */
export const registerApp = (app: typeof oauthClientsTable.$inferInsert) => db.insert(oauthClientsTable).values(app).onConflictDoNothing();

/**
 * Installs a registered app in `org` as its admin does: a service account at the plain member's organization role
 * (`memberRole`), bound to the app's client. A tenant installs an app once; installing it again keeps the first. Returns the
 * installation's id.
 */
export async function installApp(org: OrgPath, adminCookie: string, clientId: string) {
  const [installed] = await db
    .select({ id: serviceAccountsTable.id })
    .from(serviceAccountsTable)
    .where(and(eq(serviceAccountsTable.tenantId, org.tenantId), eq(serviceAccountsTable.oauthClientId, clientId)));
  if (installed) return installed.id;
  const call = await createAppClient();
  const { data } = await call(createServiceAccount, {
    path: { tenantId: org.tenantId, organizationId: org.id },
    body: { name: 'Portfolio installation', role: memberRole },
    headers: { ...defaultHeaders, Cookie: adminCookie },
  });
  const installationId = (data as { serviceAccount: { id: string } }).serviceAccount.id;
  await db.update(serviceAccountsTable).set({ oauthClientId: clientId }).where(eq(serviceAccountsTable.id, installationId));
  return installationId;
}

/** A page's text with the HTML escapes of its attribute values undone. */
export const decodeHtml = (value: string) =>
  value.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** The hidden fields and the address of an auto-posting page. */
export const parseForm = (page: string) => {
  const fields = Object.fromEntries(
    [...page.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, decodeHtml(value)]),
  );
  return { action: decodeHtml(/<form method="post" action="([^"]*)"/.exec(page)?.[1] ?? ''), fields };
};

/**
 * A launch's authentication request at the platform's issuer, as a browser sends it: the navigation from the LTI tool,
 * which carries no session cookie, then the post of the platform's page that sends it on, with `cookie`, the app
 * session this browser holds, if any. Returns the page the launch endpoint answers last.
 */
export async function sendLtiAuthenticationRequest(issuer: string, query: URLSearchParams, cookie?: string) {
  const first = await fetch(`${issuer}/lti/authorize?${query}`);
  const page = parseForm(await first.text());
  if (page.fields.resubmitted !== '1') return { response: first, ...page };
  const response = await fetch(new URL(new URL(page.action).pathname, issuer), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie && { Cookie: cookie }) },
    body: new URLSearchParams(page.fields),
  });
  return { response, ...parseForm(await response.text()) };
}

type AppFetch = (path: string, init?: RequestInit) => Response | Promise<Response>;

/** The handoff code a finished launch's redirect carries in its fragment. */
export const handoffCodeOf = (response: Response) =>
  new URLSearchParams(new URL(response.headers.get('Location') ?? '').hash.slice(1)).get(embeddedHandoffKey) ?? '';

/** What an embedded page sends: its token, and the cookies beside it, the browser key among them. */
export const embeddedHeaders = ({ token, cookie }: { token: string; cookie: string }) => ({ Cookie: cookie, [embeddedSessionHeader]: token });

/** The browser key cookie a response set, as its Set-Cookie line and the `Cookie` pair; undefined for none. */
export const browserKeyCookieOf = (response: Response) => {
  const line = response.headers.getSetCookie().find((set) => set.startsWith(`${authCookieName('embedded-browser-key')}=`));
  return line ? { line, pair: line.split(';')[0] } : undefined;
};

/** The embedded page redeeming a handoff code beside a browser key cookie, as it does on its first load. */
export const redeemHandoff = (fetchApp: AppFetch, code: string, cookie: string) =>
  fetchApp('/auth/lti:redeem-handoff', {
    method: 'POST',
    headers: { ...embeddedHeaders({ token: '', cookie }), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });

/** What the embedded page of a finished launch holds: the browser key cookie and the token its handoff redeems. */
export async function embeddedSessionOf(fetchApp: AppFetch, finished: Response) {
  const cookie = browserKeyCookieOf(finished)?.pair ?? '';
  const redeemed = await redeemHandoff(fetchApp, handoffCodeOf(finished), cookie);
  expect(redeemed.status).toBe(200);
  const { token }: { token: string } = await redeemed.json();
  return { cookie, token };
}

export interface TestOauthServer {
  provider: Provider;
  /** `http://127.0.0.1:<port>/oauth`: the mounted prefix, as the reverse proxy would present it. */
  issuer: string;
  close: () => Promise<void>;
}

/**
 * The authorization server in-process on a random port; tokens verify against the same keystore the guards read. Tests
 * reach it over real HTTP, so it lifts the fetch stub tests/setup.ts puts on every file.
 */
export async function startTestOauthServer(): Promise<TestOauthServer> {
  vi.unstubAllGlobals();
  await ensureSigningKeys();
  const provider = await createProvider();
  const server: Server = createServer(createOauthListener(provider)).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/oauth`;
  return { provider, issuer, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/**
 * Answers the provider's fetch of a Client ID Metadata Document from memory, keyed by the `client_id` URL; every other
 * request goes out through the guarded fetch as usual. Returns the restore function.
 */
export function serveClientMetadataDocuments(documents: Record<string, Record<string, unknown>>): () => void {
  vi.mocked(guardedFetch).mockImplementation(async (url, init) => {
    const document = documents[url];
    return document ? jsonAnswer(url, 200, { client_id: url, ...document }) : realGuardedFetch(url, init);
  });
  return () => vi.mocked(guardedFetch).mockImplementation(realGuardedFetch);
}

/** What the guarded fetch answers for a JSON document a test serves. */
export const jsonAnswer = (url: string, status: number, document: unknown): GuardedResponse => {
  const body = Buffer.from(JSON.stringify(document));
  return { url, status, headers: new Headers({ 'content-type': 'application/json' }), body, text: body.toString() };
};

export async function clientCredentialsToken(
  issuer: string,
  client: { clientId: string; clientSecret: string },
  params: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const basic = Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64');
  const response = await fetch(`${issuer}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
    body: new URLSearchParams({ grant_type: 'client_credentials', ...params }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const base64url = (buffer: Buffer) => buffer.toString('base64url');

export interface AuthorizationInput {
  clientId: string;
  redirectUri: string;
  scope: string;
  /** Left out, the request names no resource. */
  resource?: string;
  /** The app session a fresh browser starts with; ignored with `browser`. */
  sessionCookie?: string;
  /** A browser that already holds cookies, the authorization server's own included, and keeps what it receives. */
  browser?: CookieJar;
  /** The OIDC `prompt` parameter, such as `none` for a request that may ask nobody. */
  prompt?: string;
  /** False sends no code challenge, as a client that skips PKCE does; default true. */
  pkce?: boolean;
}

type TokenResponse = { status: number; body: Record<string, unknown> };

/**
 * The authorization request with PKCE as a public client, up to where the provider sends the browser first: straight
 * back to the client (`code`, or the error `redirect` carries) when it asks nobody, else to an interaction (`uid`).
 */
export async function startAuthorization(issuer: string, input: AuthorizationInput) {
  const browser = input.browser ?? new CookieJar(input.sessionCookie ? [input.sessionCookie] : []);
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  const state = base64url(randomBytes(8));

  const authorize = new URL(`${issuer}/auth`);
  authorize.search = new URLSearchParams({
    client_id: input.clientId,
    response_type: 'code',
    redirect_uri: input.redirectUri,
    scope: input.scope,
    ...(input.resource && { resource: input.resource }),
    ...(input.prompt && { prompt: input.prompt }),
    ...(input.pkce !== false && { code_challenge: challenge, code_challenge_method: 'S256' }),
    state,
  }).toString();

  const start = await fetch(authorize, { redirect: 'manual', headers: { Cookie: browser.header() } });
  browser.absorb(start);
  const location = start.headers.get('location') ?? '';
  const uid = /\/oauth\/interaction\/([^/?]+)/.exec(location)?.[1] ?? null;
  const redirect = location.startsWith(input.redirectUri) ? new URL(location).searchParams : null;
  if (redirect && redirect.get('state') !== state) throw new Error('state mismatch');
  return { browser, verifier, state, status: start.status, location, uid, redirect, code: redirect?.get('code') ?? null };
}

/**
 * The authorization request with PKCE as a public client, consenting (accept) through the app's interaction routes with
 * the user's session cookie, up to the redirect back to the client: what an MCP client and the consent page do together.
 * `failure` holds the details or decision answer when it is not 200, or the error the redirect carries.
 */
export async function authorizationCode(
  issuer: string,
  input: AuthorizationInput,
): Promise<{ code: string | null; verifier: string; consent: Record<string, unknown>; failure: TokenResponse | null }> {
  const origin = new URL(issuer).origin;
  const { browser: jar, verifier, state, status, location: interaction, uid } = await startAuthorization(issuer, input);
  if (status !== 303 || !uid) throw new Error(`Expected an interaction redirect, got ${status} ${interaction}`);

  const details = await fetch(`${origin}/oauth/interaction/${uid}/details`, { headers: { Cookie: jar.header() } });
  const consent = (await details.json()) as Record<string, unknown>;
  if (details.status !== 200) return { code: null, verifier, consent, failure: { status: details.status, body: consent } };

  const decision = await fetch(`${origin}/oauth/interaction/${uid}/consent`, {
    method: 'POST',
    headers: { Cookie: jar.header(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ accept: true }),
  });
  jar.absorb(decision);
  if (decision.status !== 200) {
    return { code: null, verifier, consent, failure: { status: decision.status, body: await decision.json() } };
  }
  const { redirectUrl } = (await decision.json()) as { redirectUrl: string };

  // Resume the authorization request; the provider may hop once more before landing on the client's redirect URI.
  let location = redirectUrl;
  let code: string | null = null;
  for (let hop = 0; hop < 5 && !code; hop++) {
    const response = await fetch(location, { redirect: 'manual', headers: { Cookie: jar.header() } });
    jar.absorb(response);
    const next = response.headers.get('location');
    if (!next) throw new Error(`Authorization stopped at ${location} with ${response.status}`);
    const again = /\/oauth\/interaction\/([^/?]+)$/.exec(next)?.[1];
    if (again) {
      const why = await fetch(`${origin}/oauth/interaction/${again}/details`, { headers: { Cookie: jar.header() } });
      throw new Error(`Provider asked for another interaction: ${JSON.stringify((await why.json()).prompt)}`);
    }
    if (next.startsWith(input.redirectUri)) {
      const params = new URL(next).searchParams;
      if (params.get('state') !== state) throw new Error('state mismatch');
      if (params.get('error')) return { code: null, verifier, consent, failure: { status: 400, body: Object.fromEntries(params) } };
      code = params.get('code');
    } else {
      location = next.startsWith('/') ? `${origin}${next}` : next;
    }
  }
  if (!code) throw new Error('No authorization code after 5 hops');
  return { code, verifier, consent, failure: null };
}

async function tokenRequest(issuer: string, params: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(`${issuer}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** The code exchange of a public client (PKCE, no client authentication). */
export function exchangeCode(
  issuer: string,
  input: { clientId: string; redirectUri: string; code: string; verifier: string },
): Promise<TokenResponse> {
  return tokenRequest(issuer, {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.verifier,
  });
}

/** The refresh_token grant of a public client; the provider rotates the refresh token on every use. */
export function refreshAccessToken(issuer: string, input: { clientId: string; refreshToken: string }) {
  return tokenRequest(issuer, { grant_type: 'refresh_token', refresh_token: input.refreshToken, client_id: input.clientId });
}

/** Consent and code exchange in one go; a refusal on the way comes back as `status` and `body`. */
export async function authorizationCodeToken(
  issuer: string,
  input: AuthorizationInput,
): Promise<{ status: number; body: Record<string, unknown>; consent: Record<string, unknown> }> {
  const { code, verifier, consent, failure } = await authorizationCode(issuer, input);
  if (failure || !code) return { ...(failure ?? { status: 400, body: {} }), consent };
  return { ...(await exchangeCode(issuer, { ...input, code, verifier })), consent };
}
