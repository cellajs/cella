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
 * Shapes a channel's counter map into `channelIncludedSchema` before {@link countsReadableBy}.
 * @param counts - Counter keys from `channel_counters`; missing counts default to 0 and missing activity timestamps to null.
 */
export const toChannelCounts = (channelType: ChannelEntityType, counts: Partial<Record<string, number>>) => {
  const descendants = hierarchy.getOrderedDescendants(channelType);
  // Clamp negative drift to 0 in responses; CDC's daily counter check catches and repairs negatives.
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

/** Full channel counts shaped by {@link toChannelCounts}. */
export type ChannelCounts = ReturnType<typeof toChannelCounts>;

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
