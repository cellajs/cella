import { and, eq, sql } from 'drizzle-orm';
import {
  type AccessMembership,
  appConfig,
  bindingOf,
  buildSubjectFromEntity,
  type ChannelIdColumns,
  checkAccess,
  draftVisibleTo,
  hierarchy,
  type ProductEntityType,
  toColumnName,
  toTableName,
  type YjsDocScope,
} from 'shared';
import { channelTables } from '#/db/channel-tables.app';
import type { Tx } from '#/db/create-connection';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { getTableColumnNames } from '#/modules/yjs/yjs-queries';
import { withRlsTx } from './db';

/** The user's memberships in the tenant, for the permission engine. */
async function findMemberships(tx: Tx, { userId, tenantId }: { userId: string; tenantId: string }): Promise<AccessMembership[]> {
  return tx
    .select({ channelType: membershipsTable.channelType, channelId: membershipsTable.channelId, role: membershipsTable.role })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.tenantId, tenantId)));
}

/** Entity row carrying just the ancestor scope and ownership columns the permission engine needs. */
type EntityScopeRow = Partial<ChannelIdColumns> & {
  id: string;
  tenantId: string;
  organizationId: string;
  createdBy?: string | null;
  /** Set on a soft-deleted row, which a read that includes deleted rows returns. */
  deletedAt?: Date | null;
};

/**
 * The entity row's scope and ownership columns. Table and column names come from the app's schema conventions,
 * filtered to the columns the table has. Null when the table has no `id` column or the row does not exist.
 */
async function findEntityScope(tx: Tx, entityType: ProductEntityType, entityId: string): Promise<EntityScopeRow | null> {
  const table = toTableName(entityType);
  const existing = await getTableColumnNames({ var: { db: tx } }, { table });
  if (!existing.has('id')) return null;

  // Every product table holds its tenant and organization NOT NULL. Of the other keys the permission engine may read, an
  // absent `publishedAt` column counts as published, and `deletedAt` tells a soft-deleted row under a read that includes them.
  const candidateKeys = ['createdBy', 'publishedAt', 'deletedAt'];
  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    candidateKeys.push(appConfig.entityIdColumnKeys[ancestor]);
  }
  // A row of a bound type whose binding column is not read is refused: a bound row is not edited through the relay.
  const binding = bindingOf(entityType);
  if (binding) candidateKeys.push(binding.column);
  const selectKeys = [...new Set(['id', 'tenantId', 'organizationId', ...candidateKeys.filter((key) => existing.has(toColumnName(key)))])];

  const projection = selectKeys.map((key) => `"${toColumnName(key)}" AS "${key}"`).join(', ');
  const { rows } = await tx.execute<EntityScopeRow>(
    sql`SELECT ${sql.raw(projection)} FROM ${sql.raw(`"${table}"`)} WHERE "id" = ${entityId} LIMIT 1`,
  );
  return rows[0] ?? null;
}

/** Whether a channel the row is homed in or below is archived. The organization never is. */
async function isUnderArchive(tx: Tx, entityType: ProductEntityType, entity: EntityScopeRow): Promise<boolean> {
  for (const ancestor of hierarchy.resolveNonNullAncestors(entityType, entity)) {
    if (ancestor.id === entity.organizationId) continue;
    const { rows } = await tx.execute<{ archived: boolean }>(
      sql`SELECT archived FROM ${channelTables[ancestor.type]()} WHERE id = ${ancestor.id} LIMIT 1`,
    );
    if (rows[0]?.archived === true) return true;
  }
  return false;
}

/** The verdict on a socket: the document's scope, as its entity row states it; `denied` (4003); or `deleted` (4410). */
export type DocumentAuthorization = { scope: YjsDocScope } | 'denied' | 'deleted';

/**
 * Authorizes a user to edit the document a token asks for, as the backend's `getValidProduct(update)` does: one
 * RLS-scoped transaction reads the entity row and the user's memberships, then the shared permission engine decides.
 * The document's scope comes from the row, never the token: the result is the scope the session, its stored rows and
 * the materialize write use.
 *
 * The row is read with soft-deleted rows included, so a deletion is told apart from a refusal:
 * - `deleted`: the row is soft-deleted and the user may update it, or no row exists in the token's tenant. The token
 *   proves the user could update the entity within its lifetime, so a missing row was deleted.
 * - `denied`: a row in another tenant or organization than the token names, a draft the user did not author, a row
 *   homed in or below an archived channel, or a row the user may not update, deleted or not. The close code tells no
 *   one without access that an entity exists.
 *
 * @throws MissingAncestorError if the resolved entity is missing a required ancestor scope.
 */
export async function authorizeDocument(userId: string, requested: YjsDocScope): Promise<DocumentAuthorization> {
  const { entityType } = requested;
  return withRlsTx(
    requested.tenantId,
    async (tx): Promise<DocumentAuthorization> => {
      const [entity, memberships] = await Promise.all([
        findEntityScope(tx, entityType, requested.entityId),
        findMemberships(tx, { userId, tenantId: requested.tenantId }),
      ]);

      if (!entity) return 'deleted';
      // Defense in depth: RLS limits the read to the token's tenant, which a superuser connection would not.
      if (entity.tenantId !== requested.tenantId) return 'denied';
      if (entity.organizationId !== requested.organizationId) return 'denied';

      // Unpublished drafts are editable by their author alone: a lifecycle veto ahead of the engine, which has no draft vocabulary.
      if (!draftVisibleTo(entity, userId)) return 'denied';
      // An archived channel closes the products homed in it or below, as `archiveVeto` does for the API.
      if (await isUnderArchive(tx, entityType, entity)) return 'denied';

      // The row itself goes into the subject: without it, every row-derived grant ('own') fails closed.
      const subject = buildSubjectFromEntity(entityType, entity);

      // Collaborative editing confers no system-admin bypass, matching the backend materialize endpoint.
      const { allowed } = checkAccess({ actorId: userId, isSystemAdmin: false, memberships, scopes: null }, 'update', subject);
      if (!allowed) return 'denied';
      if (entity.deletedAt) return 'deleted';

      return { scope: { entityType, entityId: entity.id, tenantId: entity.tenantId, organizationId: entity.organizationId } };
    },
    { includeDeleted: true },
  );
}
