// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig, hierarchy } from 'shared';
import { AppError } from '#/core/app-error';
import type { UserContext } from '#/core/context';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { sendSecurityInboxEmail } from '#/modules/auth/core';
import { slugIsFree } from '#/modules/entities/operations/check-slug';
import { toCreatedChannelResponses } from '#/modules/entities/operations/to-channel-response';
import { withOrganizationDefaults } from '#/modules/organization/helpers/organization-defaults';
import type { organizationCreateBodySchema } from '#/modules/organization/organization-schema';
import { createTenant } from '#/modules/tenants/operations/create-tenant';
import { kindRestrictionsPatch } from '#/modules/tenants/tenant-restrictions';
import { countTenantsCreatedBy, lockTenantCreation } from '#/modules/tenants/tenants-queries';
import { log } from '#/utils/logger';
import { defaultWelcomeText } from '#json/text-blocks.app.json';

/**
 * Creates an organization in a `live` tenant of its own with its creator as admin, all in one tenant transaction.
 * @throws AppError 409 `slug_exists` when an organization in any tenant holds the slug (a concurrent create meets the unique key).
 * @throws AppError 403 `restrict_by_app` when a non-admin reaches `selfServiceTenantsPerUser`.
 */
export async function batchCreateOrganizationsOp(ctx: UserContext, [item]: z.infer<typeof organizationCreateBodySchema>) {
  const { user, isSystemAdmin } = ctx.var;

  if (!(await slugIsFree(ctx, item.slug, { entityType: 'organization' }))) {
    throw new AppError(409, 'slug_exists', 'warn', { entityType: 'organization', meta: { slug: item.slug } });
  }

  const { tenant, organization, membership } = await createTenant({
    tenant: { kind: 'live', restrictions: kindRestrictionsPatch('live') },
    organization: {
      name: item.name,
      shortName: item.name,
      slug: item.slug,
      languageCodes: [appConfig.defaultLanguageCode],
      welcomeText: defaultWelcomeText,
      defaultLanguageCode: appConfig.defaultLanguageCode,
      // A draft holds its invitations until it is published
      ...(item.draft && hierarchy.canDraft('organization') && { publishedAt: null }),
    },
    resolveCreator: async (txCtx) => {
      await lockTenantCreation(txCtx, { createdBy: user.id });
      const quota = appConfig.selfServiceTenantsPerUser;
      if (!isSystemAdmin && (await countTenantsCreatedBy(txCtx, { createdBy: user.id })) >= quota) {
        throw new AppError(403, 'restrict_by_app', 'warn', { meta: { resource: 'tenant', quota } });
      }
      return user;
    },
  });
  const organizationId = organization.id;

  log.info('Organization created', { organizationId });
  // Throttle operator emails per creator because any signed-in user can create tenants.
  if (appConfig.tenantKinds[tenant.kind].operatorEmails)
    await sendSecurityInboxEmail('tenant-created', { organizationId, userEmail: user.email }, user.id);
  invalidateCache.user(user.id);

  const createdCtx = { var: { ...ctx.var, organizationId, tenant } };
  const results = await toCreatedChannelResponses(createdCtx, 'organization', [withOrganizationDefaults(organization)], [membership]);
  return { results, rejectedIds: [], rejectionReasons: {} };
}
