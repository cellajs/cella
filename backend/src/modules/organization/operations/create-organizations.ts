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
import { findOrganizationByTenant, insertOrganization } from '#/modules/organization/organization-queries';
import type { organizationCreateBodySchema } from '#/modules/organization/organization-schema';
import { log } from '#/utils/logger';
import { defaultWelcomeText } from '#json/text-blocks.app.json';

/**
 * Creates the tenant's one organization with its creator as admin.
 * @throws 403 `restrict_by_app` when the tenant holds its organization.
 * @throws 409 `resource_already_exists` when another create of the tenant commits first.
 */
export async function createOrganizationsOp(ctx: UserContext & ActorContext, [item]: z.infer<typeof organizationCreateBodySchema>) {
  const { user, tenant, tenantId } = ctx.var;

  // The unique index on `organizations.tenant_id` backs this check against a concurrent create, which it answers with a 409.
  if (await findOrganizationByTenant(ctx, { tenantId })) throw new AppError(403, 'restrict_by_app', 'warn', { entityType: 'organization' });

  const creatorRole = hierarchy.getMostPrivilegedRole('organization');

  // One transaction with the creator's membership: an organization without an admin would take the tenant's one organization.
  // A tenant transaction, since an `organization.created` handler may write product rows.
  const { organization, membership } = await tenantWrite(ctx, async (txCtx) => {
    const organization = await insertOrganization(txCtx, {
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
    });
    const [membership] = await insertMemberships(txCtx, {
      items: [{ userId: user.id, createdBy: user.id, role: creatorRole, entity: organization }],
    });
    const memberCtx = await organizationMemberContext(txCtx, { user, tenant, organization });
    await dispatchMutation(memberCtx, 'organization.created', { after: [organization] });
    return { organization, membership };
  });

  log.info('Organization created', { organizationId: organization.id });
  invalidateCache.user(user.id);

  // The counts hold the creator alone: CDC has counted nothing for the new organization yet.
  const included = { membership: toMembershipBase(membership), counts: buildZeroCounts('organization', creatorRole) };
  const [withRefs] = await withActorRefs(ctx, [withOrganizationDefaults(organization)], [userActorRef(user)]);

  return { results: [{ ...withRefs, included }], refusedIds: [], refusalReasons: {} };
}
