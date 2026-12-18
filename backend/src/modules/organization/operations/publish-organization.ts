// review:unreviewed

import type { ActorContext, UserContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { writeChannelUpdate } from '#/modules/entities/operations/write-channel-update';
import { emailDraftInvitations } from '#/modules/memberships/operations/email-invitations';
import { type OrganizationResponse, toOrganizationResponse } from '#/modules/organization/operations/to-organization-response';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/**
 * Publishes a draft organization and emails its draft invitations; a repeat call emails only those still draft.
 * @throws The refusals of `getValidChannel` for `update`.
 */
export async function publishOrganizationOp(
  ctx: UserContext & ActorContext,
  id: string,
): Promise<{ organization: OrganizationResponse; invitationCount: number }> {
  // The publish and its `organization.updated` handlers commit together.
  const { organization, membership, published } = await tenantWrite(
    ctx,
    async (txCtx) => {
      const { entity, membership } = await getValidChannel(txCtx, id, 'organization', 'update', { forUpdate: true });
      if (entity.publishedAt !== null) return { organization: entity, membership, published: false };

      const { row: organization } = await writeChannelUpdate(txCtx, 'organization', entity, { publishedAt: getIsoDate() });
      return { organization, membership, published: true };
    },
    { includeDeleted: true },
  );

  if (published) {
    invalidateCache.org(organization.tenantId, organization.id);
    log.info('Organization published', { organizationId: organization.id });
  }

  // Of two concurrent calls, only the one whose move to pending claims the draft invitations emails them.
  const emailed = await emailDraftInvitations(ctx, { channelIds: [organization.id], organization });
  const response = await toOrganizationResponse(ctx, organization, membership, { counts: true, membership: true });

  return { organization: response, invitationCount: emailed.length };
}
