// review:unreviewed

import { nestsTooDeep } from 'shared/documents/document-limits';
import { uuidv7 } from 'uuidv7';
import { AppError } from '#/core/error';
import { hlcAfter } from '#/core/stx/hlc';
import { baseDb } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { findUserModelsByIds } from '#/modules/user/user-queries';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { sanitizeBlockMediaUrls } from '#/modules/yjs/helpers/sanitize-block-media';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';
import type { YjsMaterializeBody } from '#/modules/yjs/yjs-schema';
import { log } from '#/utils/logger';

/** Editors, tenant and organization are read on the base pool: the relay calls without a request context. */
const dbCtx = { var: { db: baseDb } };

/** `sanitized` when media URLs were blanked before the description was stored. */
interface MaterializeDescriptionResult {
  sanitized: boolean;
}

/**
 * Materializes the relay's description via the entity's update operation, crediting the newest permitted editor (even in archived channels).
 * @throws AppError 410 if deleted in the tenant (relay deletes document rows); 403 for wrong org, inactive tenant, or no permitted editor.
 * @throws AppError 409 if the log contains an outside write missing from `outsideWriteIds`; 400 `nested_too_deep` past the depth bound.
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

  const [users, tenant, organization] = await Promise.all([
    findUserModelsByIds(dbCtx, { ids: input.editors }),
    loadTenant(row.tenantId),
    resolveEntity(dbCtx, { entityType: 'organization', identifier: row.organizationId, tenantId: row.tenantId }),
  ]);
  // The entity row's foreign keys reference both: a miss means the tenant was removed after the row was read.
  if (!tenant || !organization) throw gone();
  // Reject inactive tenants, matching `tenantGuard`.
  const tenantStatus = tenantRefusal(tenant);
  if (tenantStatus) throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { resource: 'tenant', tenantStatus } });

  // The merge holds the stored value and never loses to it: an outside write it lacks gets 409.
  const editedHLC = hlcAfter(row.stx.fieldTimestamps.description, Date.parse(input.editedAt), 'yjs-relay');

  for (const editorId of input.editors) {
    const user = users.find((candidate) => candidate.id === editorId);
    if (!user) continue;
    // The editor's organization context, matching the relay's authorization.
    const ctx = await organizationMemberContext(dbCtx, { user, tenant, organization });

    try {
      // The yjs module's `<type>.updated` handler checks this window under the entity row lock.
      await yjsMaterializeWindow.run({ entityId: input.entityId, outsideWriteIds: input.outsideWriteIds }, () =>
        materializer(ctx, input.entityId, {
          ops: { description },
          stx: { mutationId: uuidv7(), sourceId: 'yjs-relay', fieldTimestamps: { description: editedHLC } },
        }),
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
