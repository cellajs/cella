// review status:unreviewed

import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';

/** The actor's membership with only the fields a decision reads; cast: test channel types are not the app's. */
export const actorMembership = (channelType: string, channelId: string, role: string, organizationId: string): MembershipBaseModel =>
  ({
    id: `mem-${channelType}-${channelId}-${role}`,
    userId: 'actor',
    channelType,
    channelId,
    organizationId,
    role,
  }) as unknown as MembershipBaseModel;
