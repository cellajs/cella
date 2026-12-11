// review status:unreviewed

import type { ActorContext, UserContext } from '#/core/context';
import { requireNoWriteBetween } from '#/core/preconditions';
import { tenantWrite } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { emailHeldInvitations } from '#/modules/memberships/operations/email-invitations';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { toOrganizationResponse } from '#/modules/organization/operations/to-organization-response';
import { publishOrganization } from '#/modules/organization/organization-queries';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

/** Publishes a draft organization and emails the invitations it held; a repeat call emails only those still held. */
export async function publishOrganizationOp(ctx: UserContext & ActorContext, id: string) {
  const { entity: organization, membership } = await getValidChannel(ctx, id, 'organization', 'update');

  const wasDraft = organization.publishedAt === null;
  // The publish and its `organization.updated` handlers commit together.
  const stamped = wasDraft
    ? await tenantWrite(
        ctx,
        async (txCtx) => {
          const userTxCtx: UserContext & ActorContext = { var: { ...ctx.var, db: txCtx.var.db } };
          const published = await publishOrganization(userTxCtx, { id: organization.id });
          if (published) {
            await dispatchMutation(userTxCtx, 'organization.updated', {
              before: [withOrganizationDefaults(organization)],
              after: [withOrganizationDefaults(published)],
            });
          }
          return published;
        },
        { includeDeleted: true },
      )
    : undefined;

  if (stamped) {
    invalidateCache.org(organization.tenantId, organization.id);
    log.info('Organization published', { organizationId: organization.id });
  }

  const raced = wasDraft && !stamped;
  if (raced) requireNoWriteBetween(ctx, 'organization', organization.id);
  // Of two concurrent calls, only the one whose release claims the held invitations emails them.
  const emailed = await emailHeldInvitations(ctx, { channelIds: [organization.id], organization });

  const current = stamped ?? (raced ? (await getValidChannel(ctx, id, 'organization', 'update')).entity : organization);
  const response = await toOrganizationResponse(ctx, current, membership, { counts: true, membership: true });

  return { organization: response, invitationCount: emailed.length };
}
