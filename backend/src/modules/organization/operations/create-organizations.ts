// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig, hierarchy } from 'shared';
import type { ActorContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { userActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { buildZeroCounts } from '#/modules/entities/helpers/build-zero-counts';
import { toMembershipBase } from '#/modules/memberships/helpers/select';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import type { InsertOrganizationModel } from '#/modules/organization/organization-db';
import { countOrganizationsByTenant, insertOrganizations } from '#/modules/organization/organization-queries';
import { organizationContract } from '#/modules/organization/organization-schema';
import { takeWithRestriction } from '#/utils/batch-refusals';
import { log } from '#/utils/logger';
import { defaultWelcomeText } from '#json/text-blocks.app.json';

/**
 * Creates the tenant's one organization with its creator as admin; other items are refused as `org_limit_reached`.
 * @throws 403 `restrict_by_app` when the tenant holds one, or its quota is spent.
 */
export async function createOrganizationsOp(ctx: UserContext & ActorContext, rawItems: z.infer<typeof organizationContract.createItemSchema>[]) {
  const items = rawItems.map((item) => organizationContract.normalizeBody(item));
  const { user, tenantId } = ctx.var;

  const existingOrgsCount = await countOrganizationsByTenant(ctx, { tenantId });

  // 1 tenant = 1 organization: a hard unique index on organizations.tenant_id.
  const leftByTenant = Math.max(0, 1 - existingOrgsCount);
  const orgQuota = ctx.var.tenant.restrictions.quotas.organization;
  const leftByQuota = orgQuota === 'unlimited' ? items.length : orgQuota - existingOrgsCount;

  const creatable = Math.min(leftByQuota, leftByTenant);

  if (creatable <= 0) throw new AppError(403, 'restrict_by_app', 'warn', { entityType: 'organization' });

  const { items: itemsToCreate, refusalState } = takeWithRestriction(items, creatable, 'org_limit_reached');

  if (itemsToCreate.length === 0) return { results: [], ...refusalState };

  const creatorRole = hierarchy.getMostPrivilegedRole('organization');

  // One transaction with the creator's membership: an organization without an admin would take the tenant's one organization.
  // A tenant transaction, since an `organization.created` handler may write product rows.
  const { organizationRecords, createdMemberships } = await tenantWrite(ctx, async (txCtx) => {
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
    for (const organization of organizationRecords) {
      const memberCtx = await organizationMemberContext(txCtx, { user, tenant: ctx.var.tenant, organization });
      await dispatchMutation(memberCtx, 'organization.created', { after: [withOrganizationDefaults(organization)] });
    }
    return { organizationRecords, createdMemberships };
  });

  log.info('Organizations created', { count: organizationRecords.length, ids: organizationRecords.map((org) => org.id) });
  invalidateCache.user(user.id);

  const counts = buildZeroCounts('organization', creatorRole);

  const membershipByOrgId = new Map(createdMemberships.map((membership) => [membership.organizationId, membership]));

  const orgsWithAudit = await withActorRefs(ctx, organizationRecords, [userActorRef(user)]);

  const organizationResponses = orgsWithAudit.map((org) => {
    const membership = membershipByOrgId.get(org.id);
    if (!membership) throw new Error(`Organization ${org.id} was created without its creator's membership`);
    const included = { membership: toMembershipBase(membership), counts };
    return { ...withOrganizationDefaults(org), included };
  });

  return { results: organizationResponses, ...refusalState };
}
