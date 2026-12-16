// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { getMfaChallenge, openLinkToken, sendMagicLink } from 'sdk';
import { appConfig } from 'shared';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { actorsTable } from '#/modules/actors/actors-db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { addProvenEmail } from '#/modules/user/operations/email-proof';
import { usersTable } from '#/modules/user/user-db';
import { log } from '#/utils/logger';
import { defaultHeaders, signUpUser } from '../fixtures';
import { authCookie, cookieChange, createTestOrganization, createTestUser, enableMFAForUser, insertTestToken, setCookiePair } from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['magic'], selfRegistration: true });

afterEach(async () => await clearDatabase());

/** A user without `lastSignInAt` counts as new. */
async function makeReturning(userId: string) {
  await db.update(actorsTable).set({ lastSignInAt: new Date().toISOString() }).where(eq(actorsTable.id, userId));
}

/** Returns the raw token and the requesting browser's cookie, which lets the link sign in without a confirmation. */
async function createMagicToken(user: { id: string; email: string }, redirectPath: string | null = null) {
  const { raw, row } = await insertTestToken('magic', user, { redirectPath });
  return { rawToken: raw, requestedHere: authCookie('magic-requested', row.id) };
}

/** Waits for the user's magic token row: the request stores the row after answering. */
const getMagicToken = (userId: string) =>
  vi.waitFor(async () => {
    const [token] = await db
      .select()
      .from(tokensTable)
      .where(and(eq(tokensTable.userId, userId), eq(tokensTable.kind, 'magic')));
    expect(token).toBeDefined();
    return token;
  });

describe('Magic link authentication', async () => {
  const call = await createAppClient();

  describe('Send magic link', () => {
    it('should store a validated redirect path on the token', async () => {
      const user = await createTestUser(signUpUser.email);

      const { response: res } = await call(sendMagicLink, {
        body: { email: signUpUser.email, redirectPath: '/orgs/acme?tab=files#top' },
        headers: defaultHeaders,
      });

      expect(res.status).toBe(204);
      expect((await getMagicToken(user.id)).redirectPath).toBe('/orgs/acme?tab=files#top');
    });

    it.each([
      { name: 'absolute URL', redirectPath: 'https://evil.example/phish' },
      { name: 'scheme-relative URL', redirectPath: '//evil.example' },
      { name: 'backslash authority trick', redirectPath: '/\\evil.example' },
      { name: 'backend route', redirectPath: '/api/me' },
      { name: 'overlong path', redirectPath: `/${'a'.repeat(300)}` },
    ])('should drop an invalid redirect ($name)', async ({ redirectPath }) => {
      const user = await createTestUser(signUpUser.email);

      const { response: res } = await call(sendMagicLink, { body: { email: signUpUser.email, redirectPath }, headers: defaultHeaders });

      expect(res.status).toBe(204);
      expect((await getMagicToken(user.id)).redirectPath).toBeNull();
    });
  });

  describe('Invoke magic link', () => {
    it('should redirect a returning user to the stored path', async () => {
      const user = await createTestUser(signUpUser.email);
      await makeReturning(user.id);
      const { rawToken, requestedHere } = await createMagicToken(user, '/orgs/acme?tab=files');

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`${appConfig.frontendUrl}/orgs/acme?tab=files`);
    });

    it('clears the `magic-requested` cookie once the link has signed in, as the step-up link does', async () => {
      const user = await createTestUser(signUpUser.email);
      const { rawToken, requestedHere } = await createMagicToken(user);

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      expect(cookieChange(res, 'session')).toBe('set');
      expect(cookieChange(res, 'magic-requested')).toBe('cleared');
    });

    it('should follow the explicit redirect the link was requested with', async () => {
      const user = await createTestUser(signUpUser.email);
      const { rawToken, requestedHere } = await createMagicToken(user, '/orgs/acme');

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`${appConfig.frontendUrl}/orgs/acme`);
    });

    it('should land on the default path without a redirect', async () => {
      const user = await createTestUser(signUpUser.email);
      const { rawToken, requestedHere } = await createMagicToken(user);

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe(`${appConfig.frontendUrl}${appConfig.defaultRedirectPath}`);
    });

    it('should never redirect to a stored path that fails re-validation', async () => {
      // Defense in depth: a row written before validation rules tightened must not replay.
      const user = await createTestUser(signUpUser.email);
      const { rawToken, requestedHere } = await createMagicToken(user, 'https://evil.example/phish');

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      const location = res.headers.get('location');
      expect(location).not.toContain('evil.example');
      expect(location?.startsWith(appConfig.frontendUrl)).toBe(true);
    });

    it('should hand the redirect to the MFA page for an MFA user', async () => {
      const user = await createTestUser(signUpUser.email);
      await enableMFAForUser(user.id);
      const { rawToken, requestedHere } = await createMagicToken(user, '/orgs/acme');

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      const location = new URL(res.headers.get('location') ?? '');
      expect(location.pathname).toBe('/auth/mfa');
      expect(location.searchParams.get('redirect')).toBe('/orgs/acme');
      // Session must not be set before the MFA challenge completes
      expect(cookieChange(res, 'session')).toBeUndefined();

      // The challenge cookie alone names the account: the MFA page has nothing else in a browser without local state.
      const { data: pending } = await call(getMfaChallenge, { headers: { ...defaultHeaders, Cookie: setCookiePair(res, 'mfa-challenge') } });
      expect(pending).toEqual({ email: user.email });
    });
    it('should carry an invitation resume path through the MFA challenge, query string intact', async () => {
      const user = await createTestUser(signUpUser.email);
      await enableMFAForUser(user.id);
      const resumePath = '/auth/authenticate?tokenId=00000000-0000-4000-8000-000000000001';
      const { rawToken, requestedHere } = await createMagicToken(user, resumePath);

      const { response: res } = await call(openLinkToken, {
        path: { kind: 'magic', token: rawToken },
        headers: { ...defaultHeaders, Cookie: requestedHere },
      });

      expect(res.status).toBe(302);
      const location = new URL(res.headers.get('location') ?? '');
      expect(location.pathname).toBe('/auth/mfa');
      expect(location.searchParams.get('redirect')).toBe(resumePath);
    });
  });

  describe('Registration closed to the public', () => {
    const closeRegistration = () => {
      setTestConfig({ selfRegistration: false });
      onTestFinished(() => setTestConfig({ selfRegistration: true }));
    };
    const userFor = (email: string) => db.select().from(usersTable).where(eq(usersTable.email, email));
    const magicLinksFor = (email: string) =>
      db
        .select()
        .from(tokensTable)
        .where(and(eq(tokensTable.email, email), eq(tokensTable.kind, 'magic')));
    /** Requests a link for an address that gets none, and waits for the work that runs after the answer. */
    const requestNoLink = async (email: string) => {
      const logged = vi.spyOn(log, 'info');
      const { response } = await call(sendMagicLink, { body: { email }, headers: defaultHeaders });
      await vi.waitFor(() => expect(logged).toHaveBeenCalledWith('Magic link requested for unknown email'));
      return response;
    };

    it('still lets an invited address sign up', async () => {
      closeRegistration();
      const organization = await createTestOrganization();
      const inviter = await createTestUser('inviter@example.com');
      await createInvitation({ organization, email: 'invited@example.com', createdBy: inviter.id });

      const { response: res } = await call(sendMagicLink, { body: { email: 'invited@example.com' }, headers: defaultHeaders });

      expect(res.status).toBe(204);
      // The link goes out without an account: the account is created when the link is clicked.
      await vi.waitFor(async () => expect(await magicLinksFor('invited@example.com')).toEqual([expect.objectContaining({ userId: null })]));
      expect(await userFor('invited@example.com')).toHaveLength(0);
    });

    it('creates nothing for an address that was not invited, with the same response', async () => {
      closeRegistration();

      const res = await requestNoLink('stranger@example.com');

      expect(res.status).toBe(204);
      expect(await magicLinksFor('stranger@example.com')).toHaveLength(0);
      expect(await userFor('stranger@example.com')).toHaveLength(0);
    });

    it('does not count a declined invitation', async () => {
      closeRegistration();
      const organization = await createTestOrganization();
      const inviter = await createTestUser('inviter@example.com');
      const { inactiveMembership, token } = await createInvitation({ organization, email: 'declined@example.com', createdBy: inviter.id });
      await db
        .update(invitationsTable)
        .set({ status: 'declined', declinedAt: new Date().toISOString() })
        .where(eq(invitationsTable.id, inactiveMembership.id));
      await db.delete(tokensTable).where(eq(tokensTable.id, token.id));

      await requestNoLink('declined@example.com');

      expect(await magicLinksFor('declined@example.com')).toHaveLength(0);
      expect(await userFor('declined@example.com')).toHaveLength(0);
    });
  });

  describe('Proven secondary address', () => {
    it('signs in to the account that proved the address, creating no second user', async () => {
      const user = await createTestUser(signUpUser.email);
      await addProvenEmail({ var: { db } }, { userId: user.id, email: 'work@example.com', via: 'surfconext' });

      const { response: res } = await call(sendMagicLink, { body: { email: 'work@example.com' }, headers: defaultHeaders });

      expect(res.status).toBe(204);
      const token = await getMagicToken(user.id);
      expect(token.email).toBe('work@example.com');
      expect(await db.select().from(usersTable).where(eq(usersTable.email, 'work@example.com'))).toHaveLength(0);
    });
  });

  describe('Invoke token kind restriction', () => {
    it('should reject invoking an mfa-challenge token', async () => {
      // An `mfa-challenge` token lives only in a cookie: the invoke route's param schema excludes the kind.
      // A raw request: the generated SDK already refuses the `mfa-challenge` kind client-side.
      const { baseApp } = await import('#/routes');
      const res = await baseApp.request(`/auth/invoke-token/mfa-challenge/${nanoid(40)}`, { headers: defaultHeaders });

      expect(res.status).toBe(400);
    });
  });
});
