// review status:unreviewed

import type { ActorBinding, ActorContext } from '#/core/context';
import { toChannelResponse } from '#/modules/entities/operations/to-channel-response';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';

/** An organization as one response answers it (`toChannelResponse`), config defaults merged under its sparse flags and setup config. */
export const toOrganizationResponse = (
  ctx: ActorContext,
  organization: OrganizationModel,
  binding: ActorBinding | null,
  include: { counts: boolean; membership: boolean },
) => toChannelResponse(ctx, 'organization', withOrganizationDefaults(organization), binding, include);
