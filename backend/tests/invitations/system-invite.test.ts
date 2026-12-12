// review status:unreviewed

import { eq } from 'drizzle-orm';
import { inviteUsers, listRequests, sendMagicLink } from 'sdk';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { requestsTable } from '#/modules/requests/requests-db';
import { stampWaitlistRequestEmailed } from '#/modules/requests/requests-queries';
import { hashToken } from '#/utils/hash-token';
import { defaultHeaders } from '../fixtures';
import { createSystemAdminUser, createTestSession, createTestUser, emailedLink, openHeldLink } from '../helpers';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'], selfRegistration: true });

afterEach(async () => await clearDatabase());

describe('System Invitation', async () => {
  const call = await createAppClient();

  async function createAdminSession() {
    const admin = await createSystemAdminUser('admin@example.com');
    return await createTestSession(admin);
  }

  async function makeInviteRequest(emails: string[], sessionCookie: string) {
    return await call(inviteUsers, { body: { emails }, headers: { ...defaultHeaders, Cookie: sessionCookie } });
  }

  describe('Basic Functionality', () => {
    it('should invite new users successfully', async () => {
      const sessionCookie = await createAdminSession();
      const { response: res, data } = await makeInviteRequest(['user1@example.com', 'user2@example.com'], sessionCookie);

      expect(res.status).toBe(200);
      const response = data as { results: any[]; refusedIds: string[]; invitationCount: number };
      expect(response.invitationCount).toBe(2);
      expect(response.refusedIds).toHaveLength(0);

      const tokens = await db.select().from(tokensTable).where(eq(tokensTable.kind, 'invitation'));
      expect(tokens).toHaveLength(2);
      // The last email carries the link of one of the minted tokens.
      expect(tokens.map(({ secretHash }) => secretHash)).toContain(hashToken(emailedLink('inviteLink').token));
    });

    it('should filter out existing users', async () => {
      await createTestUser('existing@example.com');
      const sessionCookie = await createAdminSession();
      const { response: res, data } = await makeInviteRequest(['existing@example.com', 'newuser@example.com'], sessionCookie);

      expect(res.status).toBe(200);
      const response = data as { results: any[]; refusedIds: string[]; invitationCount: number };
      expect(response.invitationCount).toBe(1);
      expect(response.refusedIds).toContain('existing@example.com');
    });

    it('should handle duplicate emails in single request', async () => {
      const sessionCookie = await createAdminSession();
      const { response: res, data } = await makeInviteRequest(['user@example.com', 'user@example.com'], sessionCookie);

      expect(res.status).toBe(200);
      const response = data as { results: any[]; refusedIds: string[]; invitationCount: number };
      expect(response.invitationCount).toBe(1);
      expect(response.refusedIds).toHaveLength(0);
    });
  });

  describe('Lifetime', () => {
    // Confirming the link moves the token's expiry to the end of its sign-in window: the invitation keeps its week.
    it('still admits the invited address to sign up once the window of its confirmed link has ended', async () => {
      setTestConfig({ enabledAuthMethods: ['passkey', 'magic'], selfRegistration: false });
      onTestFinished(() => setTestConfig({ enabledAuthMethods: ['passkey'], selfRegistration: true }));
      await makeInviteRequest(['invited@example.com'], await createAdminSession());
      await openHeldLink('invitation', emailedLink('inviteLink', 'invited@example.com').token);
      const [confirmed] = await db.select().from(tokensTable).where(eq(tokensTable.kind, 'invitation'));
      expect(confirmed.redeemedAt).not.toBeNull();
      await db
        .update(tokensTable)
        .set({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
        .where(eq(tokensTable.id, confirmed.id));

      const { response } = await call(sendMagicLink, { body: { email: 'invited@example.com' }, headers: defaultHeaders });

      expect(response.status).toBe(204);
      await vi.waitFor(async () => expect(await db.select().from(tokensTable).where(eq(tokensTable.kind, 'magic'))).toHaveLength(1));
    });
  });

  describe('Waitlist', () => {
    it('marks the waitlist request of an invited address as invited, at its first invitation', async () => {
      const sessionCookie = await createAdminSession();
      await db.insert(requestsTable).values([
        { email: 'waiting@example.com', kind: 'waitlist' },
        { email: 'waiting@example.com', kind: 'info' },
        { email: 'other@example.com', kind: 'waitlist' },
      ]);

      await makeInviteRequest(['waiting@example.com'], sessionCookie);

      const { data } = await call(listRequests, { query: {}, headers: { ...defaultHeaders, Cookie: sessionCookie } });
      const listed = (data as { results: { email: string; kind: string; invited: boolean }[] }).results;
      expect(listed.filter(({ invited }) => invited).map(({ email, kind }) => ({ email, kind }))).toEqual([
        { email: 'waiting@example.com', kind: 'waitlist' },
      ]);

      // A later invitation to the address leaves the first time standing.
      const invitedAtOf = async () => (await db.select().from(requestsTable).where(eq(requestsTable.kind, 'waitlist'))).map((r) => r.emailedAt);
      const first = await invitedAtOf();
      await stampWaitlistRequestEmailed({ var: { db } }, { email: 'waiting@example.com' });
      expect(await invitedAtOf()).toEqual(first);
    });
  });

  describe('Edge Cases', () => {
    it('should prevent duplicate invitations across requests', async () => {
      const sessionCookie = await createAdminSession();

      const { response: firstRes } = await makeInviteRequest(['user@example.com'], sessionCookie);
      expect(firstRes.status).toBe(200);

      const { response: secondRes, data } = await makeInviteRequest(['user@example.com'], sessionCookie);
      expect(secondRes.status).toBe(200);

      const response = data as { results: any[]; refusedIds: string[]; invitationCount: number };
      expect(response.invitationCount).toBe(0);
      expect(response.refusedIds).toContain('user@example.com');
    });
  });
});
