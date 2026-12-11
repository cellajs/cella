// review status:unreviewed

import { getMe, getMyAuth, revokeMySessions, signOut } from 'sdk';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it } from 'vitest';
import { hashToken } from '#/utils/hash-token';
import { defaultHeaders } from '../fixtures';
import { authCookie, createTestUser, expectRefusal, insertTestSession, sessionRow } from '../helpers';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['passkey'] });

afterEach(async () => await clearDatabase());

describe('Sign-out scoping', async () => {
  const call = await createAppClient();

  // GHSA-wmjr-v86c-m9jj: sign-out checks the session secret against the database before it revokes anything.
  it("should not revoke another user's session with a forged cookie", async () => {
    const victim = await createTestUser('victim@example.com');
    const { id: victimSessionId, cookie: victimCookie } = await insertTestSession(victim);
    const victimHeaders = { ...defaultHeaders, Cookie: victimCookie };

    // Caches the victim's session: a sign-out that trusted a cached session id would find it.
    expect((await call(getMe, { headers: victimHeaders })).response.status).toBe(200);

    // The cookie is signed and names the victim's session id: only the secret is wrong.
    const forgedSecret = hashToken(nanoid(40));
    const forgedContent = `${forgedSecret}.${victimSessionId}.`;
    const forgedCookie = authCookie('session', forgedContent);

    const { response: res } = await call(signOut, { headers: { ...defaultHeaders, Cookie: forgedCookie } });

    expect(res.status).toBe(401);

    const remaining = await sessionRow(victimSessionId);
    expect(remaining.revokedAt).toBeNull();
    expect((await call(getMe, { headers: victimHeaders })).response.status).toBe(200);
  });
});

describe('Sign-out revokes the session', async () => {
  const call = await createAppClient();

  it('stamps the row with sign_out and keeps it; the cookie stops authenticating', async () => {
    const user = await createTestUser('owner@example.com');
    const session = await insertTestSession(user);
    const headers = { ...defaultHeaders, Cookie: session.cookie };

    // Caches the session first: the 401 below proves that sign-out drops the cached entry.
    expect((await call(getMe, { headers })).response.status).toBe(200);

    const { response } = await call(signOut, { headers });
    expect(response.status).toBe(204);

    const row = await sessionRow(session.id);
    expect(row).toMatchObject({ revokedBy: user.id, revocationReason: 'sign_out' });
    expect(row.revokedAt).not.toBeNull();

    const afterwards = await call(getMe, { headers });
    await expectRefusal(afterwards, 401, 'session_revoked');
  });
});

describe('Revoke my sessions', async () => {
  const call = await createAppClient();

  it('revokes another session of the user as other_session, lists it as revoked, and rejects a stranger session', async () => {
    const user = await createTestUser('owner@example.com');
    const current = await insertTestSession(user);
    const other = await insertTestSession(user);
    const stranger = await createTestUser('stranger@example.com');
    const strangerSession = await insertTestSession(stranger);
    const headers = { ...defaultHeaders, Cookie: current.cookie };

    const { data, response } = await call(revokeMySessions, { body: { ids: [other.id, strangerSession.id] }, headers });
    expect(response.status).toBe(200);
    expect(data).toMatchObject({
      results: [{ id: other.id, revocationReason: 'other_session' }],
      refusedIds: [strangerSession.id],
    });

    expect(await sessionRow(other.id)).toMatchObject({ revokedAt: expect.any(String), revokedBy: user.id });
    expect((await sessionRow(strangerSession.id)).revokedAt).toBeNull();

    const auth = await call(getMyAuth, { headers });
    expect(auth.response.status).toBe(200);
    const listed = (auth.data as { sessions: { id: string; revokedAt: string | null }[] }).sessions;
    expect(listed.find((session) => session.id === other.id)?.revokedAt).not.toBeNull();

    // A second revoke rejects the id and leaves the first stamp in place.
    const again = await call(revokeMySessions, { body: { ids: [other.id] }, headers });
    expect(again.data).toMatchObject({ results: [], refusedIds: [other.id] });
  });

  it('revoking the current session is a sign-out', async () => {
    const user = await createTestUser('owner@example.com');
    const current = await insertTestSession(user);
    const headers = { ...defaultHeaders, Cookie: current.cookie };

    const { response } = await call(revokeMySessions, { body: { ids: [current.id] }, headers });
    expect(response.status).toBe(200);
    expect((await sessionRow(current.id)).revocationReason).toBe('sign_out');

    const afterwards = await call(getMe, { headers });
    expect(afterwards.response.status).toBe(401);
  });
});
