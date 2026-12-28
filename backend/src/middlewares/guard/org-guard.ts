// review:unreviewed

import { AppError } from '#/core/app-error';
import { xMiddleware } from '#/core/x-middleware';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { isMembershipRow } from '#/modules/memberships/helpers/select';
import { withOrganizationDefaults } from '#/modules/organization/helpers/organization-defaults';
import { loadOrganization } from '#/modules/organization/organization-queries';

/**
 * Loads the organization `tenantGuard` admitted the actor to, with its archived channel ids.
 * Returns 404 for an organization row that is missing while its tenant exists.
 */
export const orgGuard = xMiddleware(
  {
    functionName: 'orgGuard',
    type: 'x-guard',
    errors: [404],
    requires: ['actor', 'tenant'],
    provides: ['organization'],
    name: 'Organization',
    description: 'Loads this organization.',
  },
  async (ctx, next) => {
    const { organizationId, actor } = ctx.var;

    const orgRow = await loadOrganization(ctx, { organizationId });
    if (!orgRow) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });

    const organization = withOrganizationDefaults(orgRow);

    const orgMembership =
      actor.bindings.find((binding) => binding.organizationId === organizationId && binding.channelType === 'organization') ?? null;
    // A service account's binding is not a membership row; the organization-level membership is a user's only.
    const orgWithMembership = { ...organization, membership: orgMembership && isMembershipRow(orgMembership) ? orgMembership : null };

    ctx.set('organization', orgWithMembership);
    ctx.set('archivedChannelIds', await loadArchivedChannelIds(ctx, organizationId));

    await next();
  },
);
