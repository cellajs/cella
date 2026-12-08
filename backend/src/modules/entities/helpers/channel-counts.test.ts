import { type Access, type AccessScope, appConfig, type ChannelEntityType, checkAccess, hierarchy, isProduct, rowToCheckFrom } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { describe, expect, it } from 'vitest';
import type { ActorBinding } from '#/core/context';
import { zeroChannelCounts } from '#/modules/entities/helpers/build-zero-counts';
import { actorMembership } from '#/permissions/tests/actor-membership';
import { countsAsSeenBy } from './channel-counts';

const idOf = Object.fromEntries(appConfig.channelEntityTypes.map((type) => [type, generateId()]));
const keyOf: Record<string, string> = appConfig.entityIdColumnKeys;

/** A channel of the type with every channel above it, each on its own id. */
const channelRowOf = (channelType: ChannelEntityType) => ({
  id: idOf[channelType],
  ...Object.fromEntries(hierarchy.getOrderedAncestors(channelType).map((level) => [keyOf[level], idOf[level]])),
});

/**
 * Every home a row of `productType` can have under the channel, as the id columns of its row to check: at or above the
 * channel the channel's ids, between the channel and the home an id no one holds a grant on, below the home null.
 */
const placementsUnder = (productType: string, channelType: ChannelEntityType) => {
  const ancestors = hierarchy.getOrderedAncestors(productType);
  const below = ancestors.slice(0, ancestors.indexOf(channelType));
  return [...below, channelType].map((home) =>
    Object.fromEntries(
      ancestors.map((level) => {
        if (!below.includes(level)) return [keyOf[level], idOf[level]];
        return [keyOf[level], below.indexOf(level) < below.indexOf(home) || home === channelType ? null : generateId()];
      }),
    ),
  );
};

/** Each channel type, each role at it or above it, unmasked and as a key that reads the channel type alone. */
const cases = appConfig.channelEntityTypes.flatMap((channelType) =>
  [channelType, ...hierarchy.getOrderedAncestors(channelType)].flatMap((level) =>
    hierarchy.getRoles(level).flatMap((role) => {
      const scopeLists: (AccessScope[] | null)[] = [null, [`${channelType}:read`]];
      return scopeLists.map((scopes) => ({ channelType, level, role, scopes }));
    }),
  ),
);

/**
 * A precomputed count takes no row filter: a type's key may reach only a reader the engine lets read every row of the
 * type under the channel, wherever below it the row is homed and whoever wrote it. Runs on the app's hierarchy and matrix.
 */
describe('Channel counts as a reader sees them', () => {
  it.each(cases)('$channelType counts for a $level $role (scopes $scopes)', ({ channelType, level, role, scopes }) => {
    const channel = channelRowOf(channelType);
    const access: Access<ActorBinding> = {
      actorId: 'reader',
      isSystemAdmin: false,
      scopes,
      bindings: [actorMembership(level, idOf[level], role, idOf.organization)],
    };
    const seen = countsAsSeenBy(access, channelType, channel, zeroChannelCounts(channelType));

    for (const productType of hierarchy.getOrderedDescendants(channelType).filter((type) => isProduct(type))) {
      const readsAll = placementsUnder(productType, channelType).every(
        (columns) => checkAccess(access, 'read', rowToCheckFrom(productType, columns, { createdBy: 'another-actor' })).allowed,
      );
      const present = [seen.entities, seen.entitiesSelf, seen.activity].map((record) => productType in record);
      expect({ productType, present }).toEqual({ productType, present: [readsAll, readsAll, readsAll] });
    }
  });
});
