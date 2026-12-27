// review:unreviewed

import type { OrganizationFlags, OrganizationSetupConfig } from 'shared';
import type { ActorBinding, ActorContext } from '#/core/context';
import type { WithActorRefs } from '#/modules/actors/actor-refs';
import { type ResponseIncluded, toChannelResponse } from '#/modules/entities/operations/to-channel-response';
import { withOrganizationDefaults } from '#/modules/organization/helpers/organization-defaults';
import type { OrganizationModel } from '#/modules/organization/organization-db';

/** What {@link toOrganizationResponse} returns. */
export type OrganizationResponse = WithActorRefs<
  OrganizationModel & { organizationFlags: OrganizationFlags; setupConfig: OrganizationSetupConfig }
> & {
  included: ResponseIncluded;
};

/** An organization as one response returns it (`toChannelResponse`), config defaults merged under its sparse flags and setup config. */
export const toOrganizationResponse = (
  ctx: ActorContext,
  organization: OrganizationModel,
  binding: ActorBinding | null,
  include: { counts: boolean; membership: boolean },
): Promise<OrganizationResponse> => toChannelResponse(ctx, 'organization', withOrganizationDefaults(organization), binding, include);
