// review:unreviewed

import { type Access, type ChannelEntityType, checkAccess, hierarchy, readGrants, readsWholeChannel, rowToCheck } from 'shared';
import type { ActorBinding } from '#/core/context';
import type { zeroChannelCounts } from '#/modules/entities/helpers/build-zero-counts';
import { type ChannelRow, channelIdsAt } from '#/permissions/read-grants';
import { readsPeople } from '#/permissions/readable-people';

/** A channel's counts as its counter row holds them, before {@link countsReadableBy}. */
export type ChannelCounts = ReturnType<typeof zeroChannelCounts>;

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
