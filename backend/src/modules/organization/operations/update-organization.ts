// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { ActorContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { requireSlugFree } from '#/modules/entities/operations/check-slug';
import { deleteReplacedImages } from '#/modules/entities/operations/delete-replaced-images';
import { writeChannelUpdate } from '#/modules/entities/operations/write-channel-update';
import { type OrganizationResponse, toOrganizationResponse } from '#/modules/organization/operations/to-organization-response';
import type { organizationUpdateBodySchema } from '#/modules/organization/organization-schema';
import { requireTenantSlugChange } from '#/modules/tenants/tenant-restrictions';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';
import { applyMergePatch } from '#/utils/merge-patch';
import { requireBlockMediaUrls } from '#/utils/validate-block-media';

/**
 * Updates an organization; `organizationFlags`, `setupConfig` and `toolsConfig` are merge patches (RFC 7396).
 * @throws The rejections of `getValidChannel` for `update`.
 * @throws 400 `default_language_not_offered` when a sent language field leaves the default outside the languages.
 * @throws 403 `restrict_by_tenant_kind` for a new slug in a demo.
 * @throws 409 `slug_exists` when an organization in any tenant holds the new slug.
 */
export async function updateOrganizationOp(
  ctx: ActorContext,
  id: string,
  body: z.infer<typeof organizationUpdateBodySchema>,
): Promise<OrganizationResponse> {
  const { organizationFlags, setupConfig, toolsConfig, ...input } = body;

  const { before, organization, membership, written } = await tenantWrite(ctx, async (txCtx) => {
    const { entity: before, membership } = await getValidChannel(txCtx, id, 'organization', 'update', { forUpdate: true });

    // A row already inconsistent stays saveable while neither field is sent.
    if (input.languageCodes || input.defaultLanguageCode) {
      const languageCodes = input.languageCodes ?? before.languageCodes;
      const defaultLanguageCode = input.defaultLanguageCode ?? before.defaultLanguageCode;
      if (!languageCodes.includes(defaultLanguageCode))
        throw new AppError(400, 'default_language_not_offered', 'warn', { entityType: 'organization' });
    }

    // Media in the welcome text may reference only this organization's uploads.
    if (input.welcomeText) requireBlockMediaUrls(input.welcomeText, before.id, 'organization', 'welcomeText');

    if (input.slug && input.slug !== before.slug) requireTenantSlugChange(ctx.var.tenant);
    await requireSlugFree(txCtx, before, input.slug);

    const { row: organization, written } = await writeChannelUpdate(txCtx, 'organization', before, {
      ...input,
      ...(organizationFlags && { organizationFlags: applyMergePatch(before.organizationFlags, organizationFlags) }),
      ...(setupConfig && { setupConfig: applyMergePatch(before.setupConfig, setupConfig) }),
      ...(toolsConfig && { toolsConfig: applyMergePatch(before.toolsConfig, toolsConfig) }),
    });
    return { before, organization, membership, written };
  });

  if (written) {
    invalidateCache.org(organization.id);
    await deleteReplacedImages({ holder: { organizationId: organization.id }, before, after: input });
    log.info('Organization updated', { organizationId: organization.id });
  }

  return toOrganizationResponse(ctx, organization, membership, { counts: true, membership: true });
}
