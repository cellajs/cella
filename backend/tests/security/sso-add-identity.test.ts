// review:unreviewed

import { eq } from 'drizzle-orm';
import { ssoCallback, startSsoAddIdentity, startSsoFederation } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { exchangeFederationCode } from '#/modules/auth/flows/sso/helpers/federation-client';
import { connectionsTable } from '#/modules/connections/connections-db';
import { defaultHeaders } from '../fixtures';
import {
  CookieJar,
  cookieChange,
  createTestOrganization,
  createTestUser,
  expectRejection,
  insertTestSession,
  linkIdentity,
  setCookieOf,
} from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'sso'] });

// The federation is out of reach: the mock echoes `state` and returns the claims a test hands it.
vi.mock('#/modules/auth/flows/sso/helpers/federation-client', () => ({
  createFederationAuthorizationUrl: vi.fn(async (_federation: unknown, { state }: { state: string }) => {
    const url = new URL('https://connect.test.surfconext.nl/oidc/authorize');
    url.searchParams.set('state', state);
    return url;
  }),
  exchangeFederationCode: vi.fn(),
  discoverFederation: vi.fn(),
  dropFederation: vi.fn(),
}));
// The deployment under test holds no federation client; the registry responds as if it did.
vi.mock('#/modules/auth/core/federations/federations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/modules/auth/core/federations/federations')>();
  return {
    ...actual,
    isFederationConfigured: () => true,
    requireFederation: (key: keyof typeof appConfig.federations) => ({
      ...appConfig.federations[key],
      key,
      clientId: 'test.projectcampus.com',
      clientSecret: 'test-secret',
      redirectUri: `${appConfig.apiAuthUrl}/sso/callback`,
    }),
  };
});

afterEach(async () => {
  await clearSecurityTestData();
  vi.mocked(exchangeFederationCode).mockReset();
});

const pins = () => db.select().from(tokensTable).where(eq(tokensTable.kind, 'sso-add-identity'));

/** An identity add is pinned to the account that starts it, by a token only this browser's Lax cookie carries. */
describe('starting an identity add', async () => {
  const call = await createAppClient();

  it('must not pin an identity add via a request without a session', async () => {
    const { response } = await call(startSsoAddIdentity, { headers: defaultHeaders });

    expect(response.status).toBe(401);
    expect(await pins()).toHaveLength(0);
  });

  it('pins an identity add to the signed-in account, in a Lax cookie (positive control)', async () => {
    const user = await createTestUser('adding-identity@security-test.com');
    const session = await insertTestSession(user, { steppedUpVia: 'email' });

    const { response } = await call(startSsoAddIdentity, { headers: { ...defaultHeaders, Cookie: session.cookie } });

    expect(response.status).toBe(204);
    expect(setCookieOf(response, 'sso-add-identity').line).toContain('SameSite=Lax');
    expect(await pins()).toEqual([expect.objectContaining({ userId: user.id, createdBy: user.id })]);
  });
});

/** Each start of a round trip sets the browser's state cookie; another site can trigger starts at will. */
describe('starting an institution sign-in', async () => {
  const call = await createAppClient();
  const subject = 'state-owner-subject';

  /** An institution at which the user already holds the account `subject`: the round trip ends in a sign-in. */
  const institutionOf = async (user: { id: string; email: string }) => {
    const organization = await createTestOrganization();
    const [connection] = await db
      .insert(connectionsTable)
      .values({
        organizationId: organization.id,
        kind: 'sso',
        federation: 'surfconext',
        name: 'Hogeschool Utrecht',
        claimValues: ['hu.nl'],
        status: 'active',
      })
      .returning();
    await linkIdentity(user, { subject, connectionId: connection.id });
    vi.mocked(exchangeFederationCode).mockResolvedValue({
      iss: 'https://connect.test.surfconext.nl',
      sub: subject,
      schac_home_organization: 'hu.nl',
      email: user.email,
      given_name: 'State',
      family_name: 'Owner',
    });
  };

  it('must not let repeated sign-in starts grow the request past the header limit', async () => {
    const user = await createTestUser('state-cookie@hu.nl');
    await institutionOf(user);
    const browser = new CookieJar();
    const inBrowser = () => ({ ...defaultHeaders, Cookie: browser.header() });

    // A page on another site navigates one window to the start again and again, each with a long redirect path.
    const states: string[] = [];
    for (let start = 0; start < 8; start++) {
      const query = { kind: 'auth' as const, redirectPath: `/${'a'.repeat(2000)}` };
      const { response } = await call(startSsoFederation, { path: { federation: 'surfconext' }, query, headers: inBrowser() });
      expect(response.status).toBe(302);
      states.push(new URL(response.headers.get('location') ?? '').searchParams.get('state') ?? '');
      browser.absorb(response);
    }
    expect(browser.header().match(/sso-state/g)).toHaveLength(1);
    // Node returns 431 to every request whose headers pass 16 KiB.
    expect(browser.header().length).toBeLessThan(16 * 1024);

    const callback = (state: string) => call(ssoCallback, { query: { state, code: 'test-code' }, headers: inBrowser() });

    await expectRejection(await callback(states[0]), 401, 'invalid_state');
    const { response } = await callback(states[states.length - 1]);
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');
    expect(cookieChange(response, 'sso-state')).toBe('cleared');
  });
});
