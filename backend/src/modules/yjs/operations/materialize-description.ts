import { nestsTooDeep } from 'shared/documents/document-limits';
import { uuidv7 } from 'uuidv7';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { findUserModelsByIds } from '#/modules/user/user-queries';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { sanitizeBlockMediaUrls } from '#/modules/yjs/helpers/sanitize-block-media';
import { getYjsMaterializer, type YjsMaterializerContext } from '#/modules/yjs/yjs-materializers';
import type { YjsMaterializeBody } from '#/modules/yjs/yjs-schema';
import { membershipActorVars } from '#/permissions/access';
import { log } from '#/utils/logger';

/** Editors, tenant and organization are read on the base pool: the relay calls without a request context. */
const dbCtx = { var: { db: baseDb } };

/** `sanitized` when media URLs were blanked before the description was stored. */
interface MaterializeDescriptionResult {
  sanitized: boolean;
}

/**
 * Saves the relay's description through the entity's update op, credited to the newest editor that op permits.
 * An archived home channel refuses nothing here: edits in flight when the channel was archived still save.
 * @throws AppError 410 when the row is gone from the named tenant: the relay then deletes the document's rows.
 * @throws AppError 403 for another organization.
 * @throws AppError 403 for a suspended or archived tenant, or when no editor may update: the relay keeps the edits.
 * @throws AppError 409 when the log holds an outside write missing from `outsideWriteIds`, which the save would overwrite.
 * @throws AppError 400 `nested_too_deep` for a description nested past the depth bound.
 */
export async function materializeDescriptionOp(input: YjsMaterializeBody): Promise<MaterializeDescriptionResult> {
  const { entityType } = input;
  const materializer = getYjsMaterializer(entityType);
  if (!materializer) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: `No Yjs materializer registered for ${entityType}` } });

  const gone = () => new AppError(410, 'not_found', 'warn', { entityType, meta: { reason: 'The entity is gone' } });
  const row = await tenantReadById(input.tenantId, (tx) =>
    resolveEntity({ var: { db: tx } }, { entityType, identifier: input.entityId, tenantId: input.tenantId }),
  );
  if (!row || row.tenantId !== input.tenantId) throw gone();
  if (row.organizationId !== input.organizationId) {
    throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { reason: 'Organization does not match the entity' } });
  }
  // Typed apart: the relay retries any other 400. Checked before the walk below, which recurses once per level.
  if (nestsTooDeep(input.description)) throw new AppError(400, 'nested_too_deep', 'warn', { entityType });

  const { description, sanitized, blankedBlocks } = sanitizeBlockMediaUrls(input.description, { organizationId: row.organizationId });
  if (sanitized) log.warn('Yjs materialization sanitized untrusted media URLs', { entityType, entityId: input.entityId, blankedBlocks });

  const [users, memberships, tenant, organization] = await Promise.all([
    findUserModelsByIds(dbCtx, { ids: input.editors }),
    findMembershipsByUserIds(dbCtx, { userIds: input.editors }),
    loadTenant(row.tenantId),
    resolveEntity(dbCtx, { entityType: 'organization', identifier: row.organizationId, tenantId: row.tenantId }),
  ]);
  // The entity row's foreign keys reference both: a miss means the tenant was removed after the row was read.
  if (!tenant || !organization) throw gone();
  // Refuses a tenant that serves no one, like `tenantGuard` does for every request.
  const tenantStatus = tenantRefusal(tenant);
  if (tenantStatus) throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { resource: 'tenant', tenantStatus } });

  for (const editorId of input.editors) {
    const user = users.find((candidate) => candidate.id === editorId);
    if (!user) continue;
    const bindings = memberships.filter((membership) => membership.userId === editorId);
    const membership = bindings.find((binding) => binding.organizationId === organization.id && binding.channelType === 'organization') ?? null;

    // The editor's organization context with no system-admin bypass, matching the relay's authorization.
    const ctx: YjsMaterializerContext = {
      var: {
        user,
        ...membershipActorVars(user.id, bindings),
        db: baseDb,
        tenantId: row.tenantId,
        tenant,
        organizationId: organization.id,
        organization: { ...withOrganizationDefaults(organization), membership },
        // Stated, since the archive check refuses a write below the organization on a context that names no set.
        archivedChannelIds: new Set<string>(),
      },
    };

    try {
      // An stx without `replayed` takes a fresh server HLC.
      // The yjs module's `<type>.updated` handler checks this window under the entity row lock.
      await yjsMaterializeWindow.run({ entityId: input.entityId, outsideWriteIds: input.outsideWriteIds }, () =>
        materializer(ctx, input.entityId, { ops: { description }, stx: { mutationId: uuidv7(), sourceId: 'yjs-relay', fieldTimestamps: {} } }),
      );
      return { sanitized };
    } catch (err) {
      // This editor may not update the row now, or not see it (another author's draft): try the next.
      if (err instanceof AppError && (err.status === 403 || err.status === 404)) continue;
      throw err;
    }
  }

  throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { reason: 'No editor in the log may still update the entity' } });
}
