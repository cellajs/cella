import { AppError } from '#/core/error';
import { xMiddleware } from '#/core/x-middleware';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { missingRouteParam } from '#/middlewares/guard/route-target';
import { isMembershipRow } from '#/modules/memberships/helpers/select';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { loadOrganization } from '#/modules/organization/load-organization';

/**
 * Resolves the URL's organization for a system admin or anyone bound at or below the organization.
 * A refused caller gets the 404 of a missing organization: the id is never confirmed.
 */
export const orgGuard = xMiddleware(
  {
    functionName: 'orgGuard',
    type: 'x-guard',
    errors: [404],
    requires: ['actor', 'tenant'],
    provides: ['organization'],
    name: 'Organization',
    description: 'Requires membership in this organization or in a channel inside it. System admins also pass.',
  },
  async (ctx, next) => {
    // Lowercased like the stored id: the row is cached under the id `invalidateCache.org` drops.
    const organizationId = ctx.req.param('organizationId')?.toLowerCase();
    if (!organizationId) throw missingRouteParam('organizationId');

    const { isSystemAdmin, tenantId, actor } = ctx.var;
    const { bindings } = actor;

    const missing = () => new AppError(404, 'not_found', 'warn', { entityType: 'organization' });

    // Bound to the request's tenant: an organization of another tenant never resolves.
    const orgRow = await loadOrganization(ctx, { tenantId, organizationId });
    if (!orgRow) throw missing();

    const organization = withOrganizationDefaults(orgRow);

    // A binding below the organization carries `organizationId`; beyond this foothold, the permission engine decides.
    const orgMembership = bindings.find((binding) => binding.organizationId === organization.id && binding.channelType === 'organization') ?? null;
    const isInOrganization = bindings.some((binding) => binding.organizationId === organization.id);
    if (!isSystemAdmin && !isInOrganization) throw missing();
    // A service account's binding is not a membership row; the organization-level membership is a user's only.
    const orgWithMembership = { ...organization, membership: orgMembership && isMembershipRow(orgMembership) ? orgMembership : null };

    ctx.set('organization', orgWithMembership);
    ctx.set('organizationId', orgWithMembership.id);
    ctx.set('archivedChannelIds', await loadArchivedChannelIds(ctx, { tenantId, organizationId: orgWithMembership.id }));

    await next();
  },
);
