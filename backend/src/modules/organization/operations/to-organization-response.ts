// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { ActorBinding, ActorContext } from '#/core/context';
import { toChannelResponse } from '#/modules/entities/operations/to-channel-response';
import { withOrganizationDefaults } from '#/modules/organization/helpers/organization-defaults';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { organizationSchema } from '#/modules/organization/organization-schema';

/** What {@link toOrganizationResponse} returns. */
export type OrganizationResponse = z.infer<typeof organizationSchema>;

/** An organization as one response returns it (`toChannelResponse`), config defaults merged under its sparse flags and setup config. */
export const toOrganizationResponse = (
  ctx: ActorContext,
  organization: OrganizationModel,
  binding: ActorBinding | null,
  include: { counts: boolean; membership: boolean },
): Promise<OrganizationResponse> => toChannelResponse(ctx, 'organization', withOrganizationDefaults(organization), binding, include);
