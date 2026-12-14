// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { requirePreconditionsChecked } from '#/core/preconditions';
import { filterNoOpFields } from '#/core/stx/field-versions';
import { tenantWrite } from '#/db/tenant-transaction';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { deleteReplacedImages } from '#/modules/entities/operations/delete-replaced-images';
import { type OrganizationResponse, toOrganizationResponse } from '#/modules/organization/operations/to-organization-response';
import { updateOrganization } from '#/modules/organization/organization-queries';
import type { organizationUpdateBodySchema } from '#/modules/organization/organization-schema';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';
import { applyMergePatch } from '#/utils/merge-patch';
import { requireBlockMediaUrls } from '#/utils/validate-block-media';

/**
 * Updates an organization; `organizationFlags`, `setupConfig` and `toolsConfig` are merge patches (RFC 7396).
 * @throws The refusals of `getValidChannel` for `update`.
 * @throws 400 `default_language_not_offered` when a sent language field leaves the default outside the languages.
 */
export async function updateOrganizationOp(
  ctx: ActorContext,
  id: string,
  body: z.infer<typeof organizationUpdateBodySchema>,
): Promise<OrganizationResponse> {
  const { organizationFlags, setupConfig, toolsConfig, ...input } = body;

  const { organization, membership, updated } = await tenantWrite(
    ctx,
    async (txCtx) => {
      const { entity: organization, membership } = await getValidChannel(txCtx, id, 'organization', 'update', { forUpdate: true });

      // A row already inconsistent stays saveable while neither field is sent.
      if (input.languageCodes || input.defaultLanguageCode) {
        const languageCodes = input.languageCodes ?? organization.languageCodes;
        const defaultLanguageCode = input.defaultLanguageCode ?? organization.defaultLanguageCode;
        if (!languageCodes.includes(defaultLanguageCode))
          throw new AppError(400, 'default_language_not_offered', 'warn', { entityType: 'organization' });
      }

      // Media in the welcome text may reference only this organization's uploads.
      if (input.welcomeText) requireBlockMediaUrls(input.welcomeText, organization.id, 'organization', 'welcomeText');

      const values = filterNoOpFields(organization, {
        ...input,
        ...(organizationFlags && { organizationFlags: applyMergePatch(organization.organizationFlags, organizationFlags) }),
        ...(setupConfig && { setupConfig: applyMergePatch(organization.setupConfig, setupConfig) }),
        ...(toolsConfig && { toolsConfig: applyMergePatch(organization.toolsConfig, toolsConfig) }),
      });
      // A patch that changes no field leaves the row as stored: no stamps, no activity, the same entity tag.
      if (Object.keys(values).length === 0) {
        requirePreconditionsChecked(txCtx, 'organization');
        return { organization, membership, updated: undefined };
      }

      const updated = await updateOrganization(txCtx, { id: organization.id, values: { ...values, ...updateStamps(txCtx.var.actor.id) } });
      if (!updated) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });
      await dispatchMutation(txCtx, 'organization.updated', { before: [organization], after: [updated] });
      return { organization, membership, updated };
    },
    { includeDeleted: true },
  );

  if (updated) {
    invalidateCache.org(organization.tenantId, organization.id);
    await deleteReplacedImages({ holder: { organizationId: organization.id, tenantId: organization.tenantId }, before: organization, after: input });
    log.info('Organization updated', { organizationId: organization.id });
  }

  return toOrganizationResponse(ctx, updated ?? organization, membership, { counts: true, membership: true });
}
