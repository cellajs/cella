import { sql } from 'drizzle-orm';
import type { Context, Next } from 'hono';
import { appConfig } from 'shared';
import { vi } from 'vitest';
import { getAdminDb } from '#/db/db';
import { resetMockEnforcers } from '#/mocks/mock-unique';
import { overrideConfig } from './fixtures';

type AuthStrategy = 'passkey' | 'oauth' | 'totp' | 'magic' | 'sso' | 'lti';
type OAuthProvider = 'github' | 'google' | 'microsoft';

type ConfigOverride = { enabledAuthStrategies?: AuthStrategy[]; enabledOAuthProviders?: OAuthProvider[]; selfRegistration?: boolean };

/** Empties the auth tables and every table that references them, and resets the mock enforcers. */
export async function clearDatabase() {
  resetMockEnforcers();

  await emptyTables([
    'sessions',
    'tokens',
    'passkeys',
    'identities',
    'emails',
    'users',
    'api_keys',
    'service_accounts',
    'actors',
    'oidc_payloads',
    'oauth_clients',
    // No foreign key ties `requests` to the roots; a row left behind trips the unique signup index on the next run.
    'requests',
  ]);
}

/** Per root list, the tables `TRUNCATE ... CASCADE` reaches from those roots. */
const cascadeSets = new Map<string, string[]>();

/**
 * Empties `roots` and every table referencing them, on the admin connection (`runtime_role` may not).
 * `replica` skips row triggers and foreign key checks, as `TRUNCATE` does.
 */
export async function emptyTables(roots: string[]) {
  const db = getAdminDb('test cleanup');
  const key = roots.join();
  let tables = cascadeSets.get(key);
  if (!tables) {
    const { rows } = await db.execute<{ name: string }>(sql`
      WITH RECURSIVE cascade_set(oid) AS (
        SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN ${roots}
        UNION
        SELECT con.conrelid FROM pg_constraint con JOIN cascade_set ON con.confrelid = cascade_set.oid WHERE con.contype = 'f'
      )
      SELECT DISTINCT format('%I.%I', n.nspname, c.relname) AS name
      FROM cascade_set JOIN pg_class c ON c.oid = cascade_set.oid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT c.relispartition`);
    tables = rows.map((row) => row.name);
    cascadeSets.set(key, tables);
  }
  const statements = tables.map((table) => `DELETE FROM ${table};`).join('\n');
  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL session_replication_role = replica`);
    await tx.execute(sql.raw(statements));
  });
}

/** Use at top level: vi.mock('#/middlewares/rate-limiter/core', rateLimiterCoreMock) */
export const rateLimiterCoreMock = () => ({
  rateLimiter: vi.fn().mockImplementation((mode: string, key: string, _identifiers: unknown, opts?: { functionName?: string }) => {
    const handler = async (_: Context, next: Next) => {
      await next();
    };
    // Named and marked like the real limiter: a route documents the limiter and its 400 and 429 under tests too.
    Object.defineProperty(handler, 'name', { value: opts?.functionName ?? `${key}Limiter` });
    return Object.assign(handler, { keyPrefix: `${key}_${mode}`, buckets: [], __extensionType: 'x-rate-limiter', __errors: [400, 429] });
  }),
});

/** Use at top level: vi.mock('#/middlewares/rate-limiter/helpers', rateLimiterHelpersMock) */
export const rateLimiterHelpersMock = async (importOriginal: () => Promise<Record<string, unknown>>) => {
  const actual = await importOriginal();
  return {
    ...actual,
    checkIpRateLimitStatus: vi.fn().mockResolvedValue({ isLimited: false }),
    checkRateLimitStatus: vi.fn().mockResolvedValue({ isLimited: false }),
  };
};

/** Use at top level: vi.mock('oauth4webapi', oauth4webapiMock) */
export const oauth4webapiMock = async () => {
  const actual = await vi.importActual('oauth4webapi');
  return {
    ...actual,
    generateRandomState: () => `mock-state-${Math.random().toString(36).substring(7)}`,
    generateRandomCodeVerifier: () => `mock-code-verifier-${Math.random().toString(36).substring(7)}`,
    generateRandomNonce: () => `mock-nonce-${Math.random().toString(36).substring(7)}`,
  };
};

/** Sets the sign-in methods and self-registration for the rest of the test file. */
export function setTestConfig({ selfRegistration, ...overrides }: ConfigOverride) {
  overrideConfig(appConfig, overrides);
  if (selfRegistration !== undefined) overrideConfig(appConfig.has, { selfRegistration });
}

/** In-memory cookie store behind `cookieMock`; call `clearCookieStore()` in afterEach. */
export const mockCookieStore = new Map<string, string>();
export const clearCookieStore = () => mockCookieStore.clear();

/** An auth cookie's name in test mode, which is secure and takes the `__Host-` prefix. */
const mockCookieName = (name: string) => `__Host-${appConfig.slug}-${name}-${appConfig.cookieVersion}`;

export const cookieMock = () => ({
  authCookieName: mockCookieName,
  sealAuthCookie: (_name: string, content: string) => content,
  cookieSecrets: ['test-cookie-secret-for-unit-tests'],
  setAuthCookie: vi.fn().mockImplementation((ctx, name, value, _maxAge) => {
    const stringValue = typeof value === 'string' ? value : JSON.stringify(value);
    mockCookieStore.set(name, stringValue);
    ctx.res.headers.append('set-cookie', `${mockCookieName(name)}=${stringValue}; Path=/; HttpOnly; SameSite=Lax`);
  }),
  getAuthCookie: vi.fn().mockImplementation((_ctx, name) => mockCookieStore.get(name) || null),
  deleteAuthCookie: vi.fn().mockImplementation((ctx, name) => {
    mockCookieStore.delete(name);
    ctx.res.headers.append('set-cookie', `${mockCookieName(name)}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`);
  }),
});

/** Use at top level: vi.mock('#/modules/auth/core/sessions/operations/create-session', createSessionMock) */
export const createSessionMock = async (importOriginal: () => Promise<object>) => ({
  ...(await importOriginal()),
  setUserSession: vi.fn().mockImplementation(async (ctx, _user, _provider) => {
    const sessionToken = 'mock-session-token';
    ctx.res.headers.append('set-cookie', `${mockCookieName('session')}=${sessionToken}; Path=/; HttpOnly; SameSite=Lax`);
    return sessionToken;
  }),
});

/** Use at top level: vi.mock('#/modules/auth/core/sessions/operations/resolve-session', resolveSessionMock) */
export const resolveSessionMock = async (importOriginal: () => Promise<object>) => ({
  ...(await importOriginal()),
  resolveSession: vi.fn().mockResolvedValue({ user: { id: 'test-user-id' }, session: { id: 'test-session-id' } }),
  // A route whose session is optional sees none: an emailed link opens the way it does when signed out.
  findSession: vi.fn().mockResolvedValue(null),
});
