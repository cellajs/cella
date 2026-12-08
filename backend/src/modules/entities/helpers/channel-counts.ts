import { type Access, buildPeopleSubject, type ChannelEntityType, checkAccess, hierarchy } from 'shared';
import type { ActorBinding } from '#/core/context';
import type { zeroChannelCounts } from '#/modules/entities/helpers/build-zero-counts';
import { type ChannelRow, readsWholeSubtree } from '#/permissions/reads-whole-subtree';

/** A channel's counts as its counter row holds them, before {@link countsAsSeenBy}. */
export type ChannelCounts = ReturnType<typeof zeroChannelCounts>;

/**
 * A channel's counts as the caller may read them. A type's totals and newest stamps go only to a caller that reads
 * every row of the type under the channel (`readsWholeSubtree`); the members per role only to one that reads the
 * channel's people, which a key or token without `user:read` never does.
 */
export const countsAsSeenBy = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: ChannelRow, counts: ChannelCounts) => {
  const readable = new Set<string>(
    hierarchy.getOrderedDescendants(channelType).filter((type) => readsWholeSubtree(access, type, channelType, channel)),
  );
  const readableOf = <V>(record: Partial<Record<string, V>>) => Object.fromEntries(Object.entries(record).filter(([type]) => readable.has(type)));
  const readsPeople = checkAccess(access, 'read', buildPeopleSubject(channelType, channel)).allowed;

  return {
    ...(readsPeople && { membership: counts.membership }),
    entities: readableOf(counts.entities),
    entitiesSelf: readableOf(counts.entitiesSelf),
    activity: readableOf(counts.activity),
  };
};
