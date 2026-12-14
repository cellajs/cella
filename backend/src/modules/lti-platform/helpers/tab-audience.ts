// review:unreviewed

import { type ChannelEntityType, checkAccess, rowToCheck } from 'shared';
import type { ActorBinding } from '#/core/context';
import type { LtiAudience } from '#/modules/lti-platform/lti-resource-links-db';
import { accessFrom, membershipActorVars } from '#/permissions/access';

/** A person as a tab's audience judges them: their own memberships and no token mask. */
interface TabOpener {
  personId: string;
  memberships: ActorBinding[];
}

/**
 * Whether a tab opens for a person; for `members`, no power from elsewhere replaces a membership in the channel.
 * An audience the code does not know opens for nobody.
 */
export const opensFor = (
  audience: LtiAudience,
  { personId, memberships }: TabOpener,
  channelType: ChannelEntityType,
  channel: Parameters<typeof rowToCheck>[1],
) => {
  switch (audience) {
    case 'members':
      return memberships.some((membership) => membership.channelId === channel.id);
    case 'editors': {
      const access = accessFrom({ var: membershipActorVars(personId, memberships) });
      return checkAccess(access, 'update', rowToCheck(channelType, channel)).allowed;
    }
    default:
      // A stored value outside the union is refused, and a member the switch misses fails the type check here.
      audience satisfies never;
      return false;
  }
};
