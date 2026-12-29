// review:unreviewed

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import { env } from '#/env';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { startStreamSessionRecheck } from '#/modules/entities/operations/stream-session-recheck';
import { usersTable } from '#/modules/user/user-db';
import { overrideConfig } from '../fixtures';
import { createSystemAdminUser, createTestUser } from '../helpers';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';
import {
  cancelOpenStreams,
  expectClosedWith,
  expectReleased,
  expectStillOpen,
  insertSession,
  openStream,
  openUnreadStream,
  type TestSession,
} from './session-helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const recheckIntervalMs = 60_000;

beforeAll(() => {
  // Only interval timers are fake: the stream and the database run in real time.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  // The API starts it as a daemon; the tests run no daemons.
  startStreamSessionRecheck();
});

afterAll(() => vi.useRealTimers());

afterEach(async () => {
  await cancelOpenStreams();
  await clearSecurityTestData();
});

const stamp = (sessionId: string, values: Partial<typeof sessionsTable.$inferInsert>) =>
  db.update(sessionsTable).set(values).where(eq(sessionsTable.id, sessionId));

/** A session ending made outside this process must still reach the session's open stream. */
describe('The stream recheck closes streams whose session no longer holds', () => {
  it('must not keep streaming to a session revoked on another instance via its open stream', async () => {
    const user = await createTestUser('elsewhere@security-test.com');
    const [revoked, replaced, active] = [await insertSession(user), await insertSession(user), await insertSession(user)];
    const revokedStream = await openStream(user.id, revoked);
    const replacedStream = await openStream(user.id, replaced);
    const activeStream = await openStream(user.id, active);

    // Stamped as by another instance: no in-process event reaches this process.
    const revokedAt = new Date().toISOString();
    await stamp(revoked.id, { revokedAt, revokedBy: user.id, revocationReason: 'other_session' });
    await stamp(replaced.id, { revokedAt, revocationReason: 'replaced' });

    vi.advanceTimersByTime(recheckIntervalMs);

    await expectClosedWith(revokedStream, 'unauthorized');
    await expectClosedWith(replacedStream, 'reconnect');
    expectStillOpen(user.id, activeStream);
  });

  it('must not keep streaming to an expired session via its open stream', async () => {
    const user = await createTestUser('expired@security-test.com');
    const [expired, active] = [await insertSession(user), await insertSession(user)];
    const expiredStream = await openStream(user.id, expired);
    const activeStream = await openStream(user.id, active);

    await stamp(expired.id, { expiresAt: new Date(Date.now() - 1000).toISOString() });

    vi.advanceTimersByTime(recheckIntervalMs);

    await expectClosedWith(expiredStream, 'unauthorized');
    expectStillOpen(user.id, activeStream);
  });

  it('must not keep streaming to a user deleted outside the API via their open stream', async () => {
    const [user, bystander] = [await createTestUser('removed@security-test.com'), await createTestUser('bystander@security-test.com')];
    const [removed, kept] = [await insertSession(user), await insertSession(bystander)];
    const removedStream = await openStream(user.id, removed);
    const keptStream = await openStream(bystander.id, kept);

    // The session rows go with the user.
    await getMaintenanceDb('test arrange').delete(usersTable).where(eq(usersTable.id, user.id));

    vi.advanceTimersByTime(recheckIntervalMs);

    await expectClosedWith(removedStream, 'unauthorized');
    expectStillOpen(bystander.id, keptStream);
  });

  it('keeps an admin stream from an address the role may not be used from, with no reconnect loop', async () => {
    onTestFinished(overrideConfig(env, { SYSTEM_ADMIN_IP_ALLOWLIST: '10.0.0.1' }));

    const admin = await createSystemAdminUser('remote-admin@security-test.com');
    const [adminSession, revoked] = [await insertSession(admin), await insertSession(admin)];
    const fromElsewhere = (session: TestSession) => ({ ...session, headers: { ...session.headers, 'x-forwarded-for': '10.0.0.2' } });
    const adminStream = await openStream(admin.id, fromElsewhere(adminSession));
    const revokedStream = await openStream(admin.id, fromElsewhere(revoked));

    await stamp(revoked.id, { revokedAt: new Date().toISOString(), revocationReason: 'other_session' });
    vi.advanceTimersByTime(recheckIntervalMs);

    // The recheck ran, and the admin's stream from this address stays.
    await expectClosedWith(revokedStream, 'unauthorized');
    expectStillOpen(admin.id, adminStream);
  });

  it('must not stall the recheck of every stream via a client that stopped reading', async () => {
    const [stalled, other] = [await createTestUser('stalled@security-test.com'), await createTestUser('other@security-test.com')];
    const [stalledSession, otherSession] = [await insertSession(stalled), await insertSession(other)];
    // Opened first: the recheck reaches this stalled stream before the others.
    const stalledStream = await openUnreadStream(stalled.id, stalledSession);
    const otherStream = await openStream(other.id, otherSession);

    const revokedAt = new Date().toISOString();
    await stamp(stalledSession.id, { revokedAt, revocationReason: 'other_session' });
    await stamp(otherSession.id, { revokedAt, revocationReason: 'other_session' });

    vi.advanceTimersByTime(recheckIntervalMs);

    await expectClosedWith(otherStream, 'unauthorized');

    // Later rechecks still run while the stalled client reads nothing; a read would release the stalled write.
    const late = await insertSession(other);
    const lateStream = await openStream(other.id, late);
    await stamp(late.id, { revokedAt: new Date().toISOString(), revocationReason: 'other_session' });
    await vi.waitFor(
      () => {
        vi.advanceTimersByTime(recheckIntervalMs);
        expect(lateStream.ended()).toBe(true);
      },
      { timeout: 5000, interval: 250 },
    );
    await expectClosedWith(lateStream, 'unauthorized');

    await expectReleased(stalled.id, stalledStream);
  });
});
