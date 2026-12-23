// review:unreviewed

import type { ActorContext } from '#/core/context';
import { type OrganizationResponse, toOrganizationResponse } from '#/modules/organization/operations/to-organization-response';
import { getValidChannel } from '#/permissions/get-valid-channel';

/**
 * An organization by id, with the counts and the caller's membership `include` asks for.
 * @throws The refusals of `getValidChannel` for `read`: an organization of another tenant counts as missing.
 */
export async function getOrganizationOp(ctx: ActorContext, id: string, include: string[]): Promise<OrganizationResponse> {
  const { entity, membership } = await getValidChannel(ctx, id, 'organization', 'read');

  return toOrganizationResponse(ctx, entity, membership, { counts: include.includes('counts'), membership: include.includes('membership') });
}
