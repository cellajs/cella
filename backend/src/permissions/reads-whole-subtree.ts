import { type Access, appConfig, type ChannelEntityType, type ChannelIdColumns, type EntityType, hierarchy } from 'shared';
import type { ActorBinding } from '#/core/context';
import { readScopeOf, readsWholeChannel } from '#/permissions/read-scope';

/** A channel row: its id and the id columns of the channels above it. */
export type ChannelRow = { id: string } & Partial<ChannelIdColumns>;

/**
 * Whether the caller reads every row of `entityType` under the channel, wherever below it the row lives and whoever
 * wrote it: only then does a total or a newest stamp of the type tell nothing the caller could not list. It takes a
 * read of every row, or a scope on the channel or one above it with no row condition that reaches its whole subtree.
 * @param entityType - A descendant of `channelType`, or `user` for the membership rows under the channel.
 */
export const readsWholeSubtree = (
  access: Access<ActorBinding>,
  entityType: EntityType,
  channelType: ChannelEntityType,
  channel: ChannelRow,
): boolean => {
  const idAt: Partial<Record<string, string | null>> = { [channelType]: channel.id };
  for (const level of hierarchy.getOrderedAncestors(channelType)) idAt[level] = channel[appConfig.entityIdColumnKeys[level]];
  return readsWholeChannel(readScopeOf(access, entityType, idAt.organization ?? undefined), idAt);
};
