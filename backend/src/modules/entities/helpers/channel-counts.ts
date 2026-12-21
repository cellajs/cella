// review:unreviewed

import { type Access, type ChannelEntityType, checkAccess, hierarchy, readGrants, readsWholeChannel, rowToCheck } from 'shared';
import type { ActorBinding } from '#/core/context';
import type { zeroChannelCounts } from '#/modules/entities/helpers/build-zero-counts';
import { type ChannelRow, channelIdsAt } from '#/permissions/read-grants';
import { readsPeople } from '#/permissions/readable-people';

/** Full channel counts before permission filtering via {@link countsReadableBy}. */
export type ChannelCounts = ReturnType<typeof zeroChannelCounts>;

/**
 * Filters channel counts to what `access` may read: descendant counts require full-channel read, member counts require people read, and `pending` also requires channel update.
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

/** Permission-filtered channel counts returned by {@link countsReadableBy}. */
export type ReadableChannelCounts = ReturnType<typeof countsReadableBy>;
