// review status:unreviewed

import type { ActorBinding, ActorContext } from '#/core/context';
import { withActorRef } from '#/modules/actors/actor-refs';
import { readChannelCounts } from '#/modules/entities/entities-queries';
import { isMembershipRow, toMembershipBase } from '#/modules/memberships/helpers/select';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';

/**
 * The wire shape of an organization, with the counts the caller may read and the caller's membership when asked for.
 * @param binding - A service account's binding is no membership row: only a user's membership is returned.
 */
export async function toOrganizationResponse(
  ctx: ActorContext,
  organization: OrganizationModel,
  binding: ActorBinding | null,
  include: { counts: boolean; membership: boolean },
) {
  const [counts, organizationWithAudit] = await Promise.all([
    include.counts ? readChannelCounts(ctx, 'organization', [organization]).then((byId) => byId.get(organization.id)) : undefined,
    withActorRef(ctx, withOrganizationDefaults(organization)),
  ]);
  const membership = include.membership && binding && isMembershipRow(binding) ? toMembershipBase(binding) : undefined;
  return { ...organizationWithAudit, included: { ...(membership && { membership }), ...(counts && { counts }) } };
}
