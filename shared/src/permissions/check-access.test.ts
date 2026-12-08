import { hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import { liveRowColumns } from '../testing/unbound-columns.ts';
import type { AccessScope } from './access-scopes.ts';
import { type Access, checkAccess, checkAccessPerActor, checkAccessPerRow } from './check-access.ts';
import type { Binding, RowToCheck } from './engine/types.ts';

// The attachment's ancestor chain from the app's hierarchy, so the fixture holds for any topology.
const channelIds = Object.fromEntries(hierarchy.getOrderedAncestors('attachment').map((type) => [type, `${type}1`]));
const homeType = hierarchy.getOrderedAncestors('attachment')[0];

/**
 * The key or token mask over the app's own policy: the most privileged role of the attachment's home channel may do
 * everything with attachments, so every denial below comes from `scopes` alone.
 */
const binding: Binding = {
  channelType: homeType,
  channelId: channelIds[homeType],
  organizationId: channelIds.organization,
  role: hierarchy.getMostPrivilegedRole(homeType),
  userId: 'u1',
} as Binding;

const row = (id = 'a1'): RowToCheck =>
  ({ entityType: 'attachment', id, channelIds, fields: { createdBy: 'u1', ...liveRowColumns('attachment') } }) as never;

const admin = (scopes: readonly AccessScope[] | null): Access => ({ actorId: 'u1', bindings: [binding], scopes });

describe('checkAccess with a scoped key or token', () => {
  it('an unscoped access (scopes null, what a session sets) keeps the grants', () => {
    expect(checkAccess(admin(null), 'update', row()).allowed).toBe(true);
    expect(checkAccess({ actorId: 'u1', bindings: [binding], scopes: null }, 'delete', row()).allowed).toBe(true);
  });

  it('a read scope reads and never writes', () => {
    expect(checkAccess(admin(['attachment:read']), 'read', row()).allowed).toBe(true);
    expect(checkAccess(admin(['attachment:read']), 'update', row()).allowed).toBe(false);
  });

  it('a write scope covers reads', () => {
    expect(checkAccess(admin(['attachment:write']), 'read', row()).allowed).toBe(true);
  });

  it('an empty or foreign mask fails closed even for an admin', () => {
    expect(checkAccess(admin([]), 'read', row()).allowed).toBe(false);
    expect(checkAccess(admin(['organization:write']), 'read', row()).allowed).toBe(false);
  });

  it('must not let a system admin act beyond a scoped key or token: the mask applies to the bypass too', () => {
    const systemAdmin = (scopes: readonly AccessScope[] | null): Access => ({ actorId: 'u1', isSystemAdmin: true, bindings: [], scopes });
    // Positive control: the bypass itself holds, with no membership at all.
    expect(checkAccess(systemAdmin(null), 'delete', row()).allowed).toBe(true);
    expect(checkAccess(systemAdmin(['attachment:read']), 'read', row()).allowed).toBe(true);
    expect(checkAccess(systemAdmin(['attachment:read']), 'delete', row()).allowed).toBe(false);
    expect(checkAccess(systemAdmin(['organization:write']), 'read', row()).allowed).toBe(false);
    // The batch and fan-out entry points mask the bypass alike.
    expect(checkAccessPerRow(systemAdmin(['attachment:read']), 'update', [row()]).get('a1')?.allowed).toBe(false);
    expect(checkAccessPerActor([systemAdmin(['attachment:read'])], 'update', row())[0]).toBe(false);
  });

  it('the membership is still reported when the mask denies, so callers can tell the two apart', () => {
    const result = checkAccess(admin(['attachment:read']), 'update', row());
    expect(result.allowed).toBe(false);
    expect(result.membership).not.toBeNull();
  });
});

describe('the mask applies per row in batch and fan-out', () => {
  it('batch: every row of the type is masked the same way', () => {
    const updates = checkAccessPerRow(admin(['attachment:read']), 'update', [row('a1'), row('a2')]);
    expect([...updates.values()].map((result) => result.allowed)).toEqual([false, false]);
    const reads = checkAccessPerRow(admin(['attachment:read']), 'read', [row('a1'), row('a2')]);
    expect([...reads.values()].map((result) => result.allowed)).toEqual([true, true]);
  });

  it('fan-out: each access carries its own mask', () => {
    expect(checkAccessPerActor([admin(null), admin(['attachment:read']), { visitor: true }], 'update', row())).toEqual([true, false, false]);
  });
});
