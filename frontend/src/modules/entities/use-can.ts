// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import type { ActorRef, MembershipBase } from 'sdk';
import {
  type Access,
  type ChannelEntityType,
  checkAccess,
  checkRoleAssignment,
  type EntityActionType,
  type EntityType,
  hierarchy,
  isBlockedByArchive,
  type ProductEntityType,
  peopleToCheck,
  type RowToCheck,
  rowToCheck,
  rowToCheckFrom,
  sessionAccess,
} from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { userStore, useUserStore } from '~/modules/user/user-store';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { queryClient } from '~/query/query-client';

/** A cached channel or product row, also read by its ancestor id columns. */
export interface CanRow {
  id: string;
  entityType: ChannelEntityType | ProductEntityType;
  createdBy?: Pick<ActorRef, 'id'> | null;
  archived?: boolean;
}

// A new row's id matches no membership: one fixed id spares generating an id per call.
const newRowId = 'new';

/**
 * `row` itself, or a new `entityType` row homed at `row`; null when `entityType` has no place under `row`.
 * @throws MissingAncestorError when the row lacks an ancestor id column
 */
export const toCheckFor = (entityType: EntityType, row: CanRow): RowToCheck | null => {
  const columns = asRecord(row);
  if (entityType === 'user') return hierarchy.isChannel(row.entityType) ? peopleToCheck(row.entityType, { ...columns, id: row.id }) : null;
  if (row.entityType === entityType) {
    // Drafts are served only to their readers: a cached row without `publishedAt` checks as published.
    const publishedFallback = hierarchy.canDraft(entityType) && columns.publishedAt === undefined ? { publishedAt: true } : {};
    return rowToCheck(entityType, { ...columns, ...publishedFallback, id: row.id, createdBy: row.createdBy?.id ?? null });
  }

  const ancestorIds = hierarchy.resolveAncestorIdsAt(entityType, row.entityType, columns);
  // A new row counts as published: a draft hides from all but its author, and this row has none yet.
  return ancestorIds && rowToCheckFrom(entityType, ancestorIds, { id: newRowId, fields: { publishedAt: true } });
};

/** Archived channels a write on `row` acts in or below, per the cache; a channel the cache lacks counts as unarchived. */
export const archivedChannelIds = (row: CanRow): ReadonlySet<string> => {
  const own = hierarchy.isChannel(row.entityType) && row.archived ? [row.id] : [];
  const above = hierarchy
    .resolveNonNullAncestors(row.entityType, row)
    .filter(({ type, id }) => type !== 'organization' && findInCache<CanRow>(type, id)?.archived)
    .map(({ id }) => id);
  return new Set([...own, ...above]);
};

/** The engine's decision without the archive rule, for code outside React. */
export const canAccess = (access: Access, action: EntityActionType, entityType: EntityType, row: CanRow): boolean => {
  const toCheck = toCheckFor(entityType, row);
  return !!toCheck && checkAccess(access, action, toCheck).allowed;
};

/** The signed-in user's access over their memberships; no user is a visitor. */
export const userAccess = (user: { id: string } | null, memberships: MembershipBase[]): Access =>
  user ? sessionAccess(user.id, memberships) : { visitor: true };

/** The check {@link useCan} returns. */
export type CanCheck = (action: EntityActionType, entityType: EntityType, row: CanRow) => boolean;

/** Asks the permission engine what the user may do; the backend decides. */
export function useCan({ ignoreArchive }: { ignoreArchive?: boolean } = {}): CanCheck {
  const access = useUserAccess();

  /** Whether the user may take `action` on `row` or on a new `entityType` row homed at it; `user` means its people. */
  return (action: EntityActionType, entityType: EntityType, row: CanRow): boolean => {
    if (!access || !canAccess(access, action, entityType, row)) return false;
    if (ignoreArchive) return true;
    const toCheck = toCheckFor(entityType, row);
    return !!toCheck && !isBlockedByArchive(action, toCheck, archivedChannelIds(row));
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

/** The signed-in user's access, null while their memberships load. */
function useUserAccess(): Access | null {
  const user = useUserStore((state) => state.user);
  const { data: myMemberships } = useQuery({ ...myMembershipsQueryOptions(), enabled: !!user });

  if (user && !myMemberships) return null;
  return userAccess(user, myMemberships?.results ?? []);
}

/** Null when the memberships cannot be read, e.g. offline with none cached: the caller lets the user through. */
export async function currentAccess(): Promise<Access | null> {
  const memberships = await queryClient.query({ ...myMembershipsQueryOptions(), staleTime: 'static' }).then(
    ({ results }) => results,
    () => null,
  );
  if (!memberships) return null;
  return userAccess(userStore.getState().user, memberships);
}
