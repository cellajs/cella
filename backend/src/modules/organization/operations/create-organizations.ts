import type { z } from '@hono/zod-openapi';
import { appConfig, hierarchy } from 'shared';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { userActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { buildZeroCounts } from '#/modules/entities/helpers/build-zero-counts';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import type { InsertOrganizationModel } from '#/modules/organization/organization-db';
import { countOrganizationsByTenant, insertOrganizations } from '#/modules/organization/organization-queries';
import { organizationContract } from '#/modules/organization/organization-schema';
import { log } from '#/utils/logger';
import { takeWithRestriction } from '#/utils/rejection-utils';
import { defaultWelcomeText } from '#json/text-blocks.app.json';

/**
 * Creates the tenant's one organization with its creator as admin; other items are rejected as `org_limit_reached`.
 * @throws 403 `restrict_by_app` when the tenant holds one, or its quota is spent and the caller is not a system admin.
 */
export async function createOrganizationsOp(ctx: UserContext, rawItems: z.infer<typeof organizationContract.createItemSchema>[]) {
  const items = rawItems.map((item) => organizationContract.normalizeBody(item));
  const { user, isSystemAdmin, tenantId } = ctx.var;

  const existingOrgsCount = await countOrganizationsByTenant(ctx, { tenantId });

  // 1 tenant = 1 organization: a hard unique index on organizations.tenant_id, so it binds system admins too.
  const tenantOrgSlots = Math.max(0, 1 - existingOrgsCount);

  // A soft cap: system admins bypass it.
  const orgQuota = ctx.var.tenant.restrictions.quotas.organization;
  const quotaSlots = orgQuota === 'unlimited' ? items.length : orgQuota - existingOrgsCount;

  const availableSlots = Math.min(isSystemAdmin ? items.length : quotaSlots, tenantOrgSlots);

  if (availableSlots <= 0) throw new AppError(403, 'restrict_by_app', 'warn', { entityType: 'organization' });

  const { items: itemsToCreate, rejectionState } = takeWithRestriction(items, availableSlots, 'org_limit_reached');

  if (itemsToCreate.length === 0) return { results: [], ...rejectionState };

  const creatorRole = hierarchy.getMostPrivilegedRole('organization');

  // One transaction with the creator's membership: an organization without an admin would hold the tenant's only slot.
  const { organizationRecords, createdMemberships } = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const organizationRecords = await insertOrganizations(txCtx, {
      orgs: itemsToCreate.map(
        (item): InsertOrganizationModel => ({
          name: item.name,
          shortName: item.name,
          slug: item.slug,
          tenantId,
          languageCodes: [appConfig.defaultLanguageCode],
          welcomeText: defaultWelcomeText,
          defaultLanguageCode: appConfig.defaultLanguageCode,
          createdBy: user.id,
          // A draft holds its invitations until it is published
          ...(item.draft && hierarchy.canDraft('organization') && { publishedAt: null }),
        }),
      ),
    });
    const membershipInserts = organizationRecords.map((org) => ({ userId: user.id, createdBy: user.id, role: creatorRole, entity: org }));
    const createdMemberships = await insertMemberships(txCtx, { items: membershipInserts });
    return { organizationRecords, createdMemberships };
  });

  log.info('Organizations created', { count: organizationRecords.length, ids: organizationRecords.map((org) => org.id) });
  invalidateCache.user(user.id);

  const counts = buildZeroCounts('organization', creatorRole);

  const membershipByOrgId = new Map(createdMemberships.map((membership) => [membership.organizationId, membership]));

  const orgsWithAudit = await withActorRefs(ctx, organizationRecords, [userActorRef(user)]);

  const organizationResponses = orgsWithAudit.map((org) => {
    const membership = membershipByOrgId.get(org.id)!;
    const included = { membership: toMembershipBase(membership), counts };
    return { ...withOrganizationDefaults(org), included };
  });

  return { results: organizationResponses, ...rejectionState };
}
