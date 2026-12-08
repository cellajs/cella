import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';

/** What the scope reads of a grant: a membership row and a service account's binding both carry it. */
export type ChannelScopeGrant = Pick<MembershipBaseModel, 'organizationId' | 'channelType' | 'channelId' | 'role'>;
