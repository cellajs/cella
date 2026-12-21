// review:unreviewed

import {
  type Access,
  type ChannelEntityType,
  checkAccess,
  hierarchy,
  isProduct,
  readGrants,
  readsWholeChannel,
  recordFromKeys,
  roles,
  rowToCheck,
} from 'shared';
import type { ActorBinding } from '#/core/context';
import {
  entityCountHomePrefix,
  entityCountPrefix,
  lastCreatedPrefix,
  lastUpdatedPrefix,
  memberCountPrefix,
  memberPendingKey,
  memberTotalKey,
} from '#/modules/entities/counter-keys';
import { type ChannelRow, channelIdsAt } from '#/permissions/read-grants';
import { readsPeople } from '#/permissions/readable-people';

/**
 * A channel's counts in the shape of `channelIncludedSchema`, before {@link countsReadableBy}.
 * @param counts - The `counts` of the channel's counter row; a key it lacks counts zero, and an activity time is null.
 */
export const toChannelCounts = (channelType: ChannelEntityType, counts: Partial<Record<string, number>>) => {
  const descendants = hierarchy.getOrderedDescendants(channelType);
  // A count below zero is a counting bug that CDC's verify finds: a response never shows one.
  const countOf = (key: string) => Math.max(0, counts[key] ?? 0);
  return {
    membership: {
      ...recordFromKeys(roles.all, (role) => countOf(`${memberCountPrefix}${role}`)),
      pending: countOf(memberPendingKey),
      total: countOf(memberTotalKey),
    },
    entities: recordFromKeys(descendants, (type) => countOf(`${entityCountPrefix}${type}`)),
    entitiesSelf: recordFromKeys(descendants, (type) => countOf(`${entityCountHomePrefix}${type}`)),
    activity: recordFromKeys(
      descendants.filter((descendant) => isProduct(descendant)),
      (type): { created: number | null; updated: number | null } => ({
        created: counts[`${lastCreatedPrefix}${type}`] ?? null,
        updated: counts[`${lastUpdatedPrefix}${type}`] ?? null,
      }),
    ),
  };
};

/** A channel's counts as {@link toChannelCounts} shapes them. */
export type ChannelCounts = ReturnType<typeof toChannelCounts>;

/**
 * A channel's counts as the caller may read them: a type's counts need a read of every row of it under the channel.
 * Members per role need a read of the channel's people; `pending` also needs an update, like the invitation list.
 */
export const countsReadableBy = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow, counts: ChannelCounts) => {
  const idAt = channelIdsAt(channelType, channel);
  const readable = new Set<string>(
    hierarchy.getOrderedDescendants(channelType).filter((type) => readsWholeChannel(readGrants(access, type, idAt.organization), idAt)),
  );
  const readableOf = <V>(record: Partial<Record<string, V>>) => Object.fromEntries(Object.entries(record).filter(([type]) => readable.has(type)));
  const peopleReadable = readsPeople(access, channelType, channel);
  const { pending, ...members } = counts.membership;
  const listsInvitations = peopleReadable && checkAccess(access, 'update', rowToCheck(channelType, channel)).allowed;

  return {
    ...(peopleReadable && { membership: listsInvitations ? { ...members, pending } : members }),
    entities: readableOf(counts.entities),
    entitiesSelf: readableOf(counts.entitiesSelf),
    activity: readableOf(counts.activity),
  };
};

/** A channel's counts as {@link countsReadableBy} leaves them for the caller. */
export type ReadableChannelCounts = ReturnType<typeof countsReadableBy>;
