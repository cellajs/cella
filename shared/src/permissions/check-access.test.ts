// review:unreviewed

import { hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import { existingRowColumns } from '../testing/existing-row-columns.ts';
import type { AccessScope } from './access-scopes.ts';
import { checkAccess, checkAccessPerActor, checkAccessPerRow } from './check-access.ts';
import type { Access, Binding, RowToCheck } from './engine/types.ts';

// Read from the app's hierarchy: the fixture holds for any topology.
const channelIds = Object.fromEntries(hierarchy.getOrderedAncestors('attachment').map((type) => [type, `${type}1`]));
const homeType = hierarchy.getOrderedAncestors('attachment')[0];

/** The home channel's most privileged role may do anything with attachments: every denial below comes from `scopes`. */
const binding: Binding = {
  channelType: homeType,
  channelId: channelIds[homeType],
  organizationId: channelIds.organization,
  role: hierarchy.getMostPrivilegedRole(homeType),
  userId: 'u1',
} as Binding;

// The fields hold only what the checks read: a full row of the entity type is not needed.
const row = (id = 'a1'): RowToCheck =>
  ({ entityType: 'attachment', id, channelIds, fields: { createdBy: 'u1', ...existingRowColumns('attachment') } }) as never;

const admin = (scopes: readonly AccessScope[] | null): Access => ({ actorId: 'u1', bindings: [binding], scopes });

describe('checkAccess with a scoped API key or access token', () => {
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

  it('must not let an access that holds the system role act without a binding', () => {
    // An app's call site that passes the field compiles through a variable: the engine reads no such field.
    const stale = { actorId: 'u1', isSystemAdmin: true, bindings: [], scopes: null };
    const memberless: Access = stale;
    expect(checkAccess(memberless, 'read', row()).allowed).toBe(false);
    expect(checkAccess(memberless, 'delete', row()).allowed).toBe(false);
    expect(checkAccessPerRow(memberless, 'read', [row()]).get('a1')?.allowed).toBe(false);
    expect(checkAccessPerActor([memberless], 'read', row())[0]).toBe(false);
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
