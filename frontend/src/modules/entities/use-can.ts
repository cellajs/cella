import { useQuery } from '@tanstack/react-query';
import type { ActorRef, MembershipBase } from 'sdk';
import {
  type Access,
  archiveCloses,
  boundHostIdOf,
  type ChannelEntityType,
  checkAccess,
  checkRoleAssignment,
  type EntityActionType,
  type EntityType,
  hierarchy,
  type ProductEntityType,
  peopleToCheck,
  productBindingOf,
  type RowToCheck,
  rowToCheck,
  rowToCheckFrom,
} from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { userStore, useUserStore } from '~/modules/user/user-store';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { queryClient } from '~/query/query-client';

/** A cached channel or product row, also read by its ancestor id columns. */
export type CanRow = {
  id: string;
  entityType: ChannelEntityType | ProductEntityType;
  createdBy?: Pick<ActorRef, 'id'> | null;
  archived?: boolean;
};

// A new row's id matches no membership: one fixed id spares minting an id per call.
const newRowId = 'new';

/**
 * `row` itself, or a new `entityType` row homed at `row`; null when `entityType` has no place under `row`.
 * @throws MissingAncestorError when the row lacks an ancestor id column
 */
export const toCheckFor = (entityType: EntityType, row: CanRow): RowToCheck | null => {
  const columns = asRecord(row);
  if (entityType === 'user') return hierarchy.isChannel(row.entityType) ? peopleToCheck(row.entityType, { ...columns, id: row.id }) : null;
  // A base shape and an optimistic row carry no `publishedAt`: `served: true` counts them as published.
  if (row.entityType === entityType) {
    return { ...rowToCheck(entityType, { ...columns, id: row.id, createdBy: row.createdBy?.id ?? null }), served: true };
  }

  const ancestorIds = hierarchy.ancestorIdsHomedAt(entityType, row.entityType, columns);
  return ancestorIds && rowToCheckFrom(entityType, ancestorIds, { id: newRowId });
};

/** Archived channels a write on `row` acts in or below, per the cache; a channel the cache lacks counts as live. */
export const archivedChannelIds = (row: CanRow): ReadonlySet<string> => {
  const own = hierarchy.isChannel(row.entityType) && row.archived ? [row.id] : [];
  const above = hierarchy
    .resolveNonNullAncestors(row.entityType, asRecord(row))
    .filter(({ type, id }) => type !== 'organization' && findInCache<CanRow>(type, id)?.archived)
    .map(({ id }) => id);
  return new Set([...own, ...above]);
};

/** The engine's answer without the archive rule, for code outside React. */
export const canAccess = (access: Access, action: EntityActionType, entityType: EntityType, row: CanRow): boolean => {
  const toCheck = toCheckFor(entityType, row);
  if (!toCheck) return false;
  const hostId = boundHostIdOf(toCheck);
  if (!hostId) return checkAccess(access, action, toCheck).allowed;

  // A bound row is decided through its cached host row; without that row the answer is no and the server decides.
  const hostType = productBindingOf(toCheck.entityType)?.hostProductType;
  const hostRow = hostType && hierarchy.isProduct(hostType) ? findInCache<CanRow>(hostType, hostId) : undefined;
  const host = hostRow ? toCheckFor(hostRow.entityType, hostRow) : null;
  return checkAccess(access, action, toCheck, host).allowed;
};

/** The signed-in user's access over their memberships; no user is a visitor. */
export const userAccess = (user: { id: string } | null, isSystemAdmin: boolean, memberships: MembershipBase[]): Access =>
  user ? { actorId: user.id, isSystemAdmin, scopes: null, bindings: memberships } : { visitor: true };

/**
 * Asks the permission engine what the user may do; the backend decides.
 * `asMember` answers by memberships alone, like the Yjs relay authorizing a session: no system-admin bypass.
 */
export function useCan({ asMember, ignoreArchive }: { asMember?: boolean; ignoreArchive?: boolean } = {}) {
  const access = useUserAccess(asMember);

  /** Whether the user may take `action` on `row` or on a new `entityType` row homed at it; `user` means its people. */
  return (action: EntityActionType, entityType: EntityType, row: CanRow): boolean => {
    if (!access || !canAccess(access, action, entityType, row)) return false;
    if (ignoreArchive) return true;
    const toCheck = toCheckFor(entityType, row);
    return !!toCheck && !archiveCloses(action, toCheck, archivedChannelIds(row));
  };
}

/** Whether the user may assign `role` on the channel `row`; mirrors the backend's `requireRoleAssignment`. */
export function useCanAssignRole() {
  const access = useUserAccess();

  return (role: string, row: CanRow & { entityType: ChannelEntityType }): boolean => {
    const toCheck = toCheckFor(row.entityType, row);
    return !!access && !!toCheck && checkRoleAssignment(access, { channel: toCheck, role, action: 'update' });
  };
}

/** The signed-in user's access, null while their memberships load; `asMember` drops the system-admin bypass. */
function useUserAccess(asMember?: boolean): Access | null {
  const user = useUserStore((state) => state.user);
  const isSystemAdmin = useUserStore((state) => state.isSystemAdmin);
  const { data: myMemberships } = useQuery({ ...myMembershipsQueryOptions(), enabled: !!user });

  if (user && !myMemberships) return null;
  return userAccess(user, isSystemAdmin && !asMember, myMemberships?.results ?? []);
}

/** Null when the memberships cannot be read, e.g. offline with none cached: the caller lets the user through. */
export async function currentAccess(): Promise<Access | null> {
  const memberships = await queryClient.query({ ...myMembershipsQueryOptions(), staleTime: 'static' }).then(
    ({ results }) => results,
    () => null,
  );
  if (!memberships) return null;
  const { user, isSystemAdmin } = userStore.getState();
  return userAccess(user, isSystemAdmin, memberships);
}
