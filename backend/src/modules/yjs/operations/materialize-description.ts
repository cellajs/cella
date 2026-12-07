import { nestsTooDeep } from 'shared/documents/document-limits';
import { uuidv7 } from 'uuidv7';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { tenantReadById } from '#/db/tenant-context';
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

/** The editors, the tenant and the organization are read on the base pool: the relay calls without a request context. */
const dbCtx = { var: { db: baseDb } };

/** The description is stored; `sanitized` when media URLs were blanked. */
interface MaterializeDescriptionResult {
  sanitized: boolean;
}

/**
 * Persists a Yjs collab description; called by the Yjs relay on the internal listener. The tenant and organization come
 * from the entity row: a row missing from the named tenant is gone (410, so the relay deletes the document's rows),
 * another organization is refused (403), and a description nested past the depth bound too (400 `nested_too_deep`).
 * The write is credited to the newest editor who may still update the
 * entity, through the entity's materializer, which runs the normal update operation and its permission check. When
 * no editor may, or the tenant is suspended or archived, the write is refused (403) and the relay keeps the edits. A server-origin row of the document's log
 * outside `serverRowIds` is an outside write committed after the relay read its window: the write is refused (409), so
 * it never overwrites that write, and the relay retries with a window that holds it. An archived home channel refuses
 * nothing here: the context states an empty set of archived channel ids. Edits in flight when the channel was archived
 * still save.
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
  // Named for the relay, which takes any other 400 for one that can pass, and before the walk below recurses once per level.
  if (nestsTooDeep(input.description)) throw new AppError(400, 'nested_too_deep', 'warn', { entityType });

  const { description, sanitized, blankedBlocks } = sanitizeBlockMediaUrls(input.description, { organizationId: row.organizationId });
  if (sanitized) log.warn('Yjs materialization sanitized untrusted media URLs', { entityType, entityId: input.entityId, blankedBlocks });

  const [users, memberships, tenant, organization] = await Promise.all([
    findUserModelsByIds(dbCtx, { ids: input.editors }),
    findMembershipsByUserIds(dbCtx, { userIds: input.editors }),
    loadTenant(row.tenantId),
    resolveEntity(dbCtx, { entityType: 'organization', identifier: row.organizationId, tenantId: row.tenantId }),
  ]);
  // The entity row's foreign keys hold both, so a miss is a tenant removed since that read.
  if (!tenant || !organization) throw gone();
  // As `tenantGuard` refuses every request to a tenant that serves no one; the relay keeps the edits and retries.
  const tenantStatus = tenantRefusal(tenant);
  if (tenantStatus) throw new AppError(403, 'forbidden', 'warn', { entityType, meta: { resource: 'tenant', tenantStatus } });

  for (const editorId of input.editors) {
    const user = users.find((candidate) => candidate.id === editorId);
    if (!user) continue;
    const bindings = memberships.filter((membership) => membership.userId === editorId);
    const membership = bindings.find((binding) => binding.organizationId === organization.id && binding.channelType === 'organization') ?? null;

    // This editor in the organization, as the guards set a request's context, with no system-administrator bypass,
    // matching relay authorization.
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
      // An stx without `replayed` takes a fresh server HLC. The window reaches the yjs module's `<type>.updated`
      // handler, which checks it under the entity row lock.
      await yjsMaterializeWindow.run({ entityId: input.entityId, serverRowIds: input.serverRowIds }, () =>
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
