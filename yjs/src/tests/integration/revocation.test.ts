import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { hierarchy, type YjsDocScope } from 'shared';
import { buildTestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/entity-hierarchy';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { testDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildRenewal, buildSyncUpdate, createSignedToken, mapUpdate, openSocket, readMap, startRelayServer, until } from '../helpers';
import { cleanupSeed, joinAttachmentHome, seedAttachment, seedEntityHierarchy, seedMembership, seedOrg, seedUser, storedState } from './seed';

// The real upgrade handler, authorization, relay and storage over the real database (yjs_role); only the
// backend's materialize route and the connection limiter are stubbed.
vi.mock('../../server/rate-limiter', () => ({ checkConnectionRate: vi.fn(async () => true) }));
vi.mock('../../sync/materialize', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../sync/materialize')>()),
  postMaterialize: vi.fn(async () => 'ok'),
}));

const tenantId = 'yjs-revoke-tenant';
const organizationId = '50000000-0000-4000-a000-000000000001';
const member = randomUUID();
const attachmentId = randomUUID();
const plan = toStrictHomePlan(buildTestEntityHierarchyPlan({ entityType: 'attachment', organizationId, makeChannelId: () => randomUUID() }));
const scope: YjsDocScope = { entityType: 'attachment', entityId: attachmentId, tenantId, organizationId };

let admin: pg.Client;
const relay = await startRelayServer();

beforeAll(async () => {
  admin = new pg.Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  await seedUser(admin, member, 'revoke');
  await seedOrg(admin, tenantId, organizationId, 'yjs-revoke');
  await seedEntityHierarchy(admin, plan, tenantId, member, 'yjs-revoke');
  // A plain member, who may edit what they created: the attachment is theirs.
  await seedMembership(admin, tenantId, organizationId, member, hierarchy.getDefaultRole('organization'));
  await joinAttachmentHome(admin, tenantId, organizationId, plan, member);
  await seedAttachment(admin, attachmentId, tenantId, plan, member);
});

afterAll(async () => {
  await relay.close([scope]);
  await cleanupSeed(admin, { tenantIds: [tenantId], userIds: [member], plans: [plan] });
  await admin.end();
});

/** A token for the member's attachment lasting `ttlMs`, as the token route signs one; `claims` names something else. */
const tokenFor = (ttlMs: number, claims: { userId?: string; entityId?: string; keyMaterial?: string } = {}) =>
  createSignedToken({
    userId: member,
    entityType: 'attachment',
    entityId: attachmentId,
    tenantId,
    organizationId,
    exp: Date.now() + ttlMs,
    ...claims,
  });

/** An open socket on the attachment with a token lasting `ttlMs`. */
const open = (ttlMs: number) => openSocket(`${relay.baseUrl}/${attachmentId}?token=${tokenFor(ttlMs)}`);

/** Every write the relay kept for the attachment, as one map. */
async function stored(): Promise<Record<string, unknown>> {
  const state = await storedState(scope);
  return state ? readMap(state) : {};
}

describe('revoking access reaches open sockets', () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own', delete: 'own' });

  it.each([
    ['another document', { entityId: randomUUID() }],
    ['another user', { userId: randomUUID() }],
    ['a key the backend does not hold', { keyMaterial: 'not-the-backend-key-material-of-32-chars' }],
  ])('must not keep a socket open via a renewal token for %s', async (_case, claims) => {
    const socket = await open(5 * 60 * 1000);
    socket.ws.send(buildRenewal(tokenFor(5 * 60 * 1000, claims)));
    expect(await socket.closed).toEqual({ code: 4001, reason: 'Invalid or expired token' });
  });

  it('must not write through the relay via a socket whose membership was removed', async () => {
    // Positive control: the member edits their own attachment through the relay, and a renewal keeps the socket open
    // past its first token.
    const first = await open(1500);
    first.ws.send(buildSyncUpdate(mapUpdate('before', 1)));
    await until(async () => (await stored()).before === 1);
    const renewedUntil = Date.now() + 2500;
    first.ws.send(buildRenewal(tokenFor(2500)));
    await sleep(2000);
    expect(first.ws.readyState).toBe(first.ws.OPEN);

    await admin.query('DELETE FROM memberships WHERE user_id = $1 AND tenant_id = $2', [member, tenantId]);

    // The token route refuses the next renewal: the socket closes at the expiry of the last token it renewed with.
    expect(await first.closed).toEqual({ code: 4001, reason: 'Token expired' });
    expect(Date.now()).toBeLessThan(renewedUntil + 500);

    // A reconnect with a token fetched before the revocation still verifies, but the relay authorizes against the row and
    // memberships: nothing written after the close is kept.
    const second = await open(5 * 60 * 1000);
    second.ws.send(buildSyncUpdate(mapUpdate('after', 2)));
    expect(await second.closed).toEqual({ code: 4003, reason: 'Access denied' });
    await sleep(100);
    expect(await stored()).toEqual({ before: 1 });
  });
});
