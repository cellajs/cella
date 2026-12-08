import { and, eq, sql } from 'drizzle-orm';
import {
  appConfig,
  type Binding,
  type ChannelIdColumns,
  checkAccess,
  hierarchy,
  type ProductEntityType,
  productBindingOf,
  rowToCheck,
  toColumnName,
  toTableName,
  type YjsDocScope,
} from 'shared';
import { channelTables } from '#/db/channel-tables.app';
import type { Tx } from '#/db/create-connection';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { getTableColumnNames } from '#/modules/yjs/yjs-queries';
import { withRlsTx } from './db';

/** The user's memberships in the tenant, which no RLS policy covers: the query filters by tenant itself. */
async function findMemberships(tx: Tx, { userId, tenantId }: { userId: string; tenantId: string }): Promise<Binding[]> {
  return tx
    .select({ channelType: membershipsTable.channelType, channelId: membershipsTable.channelId, role: membershipsTable.role })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.tenantId, tenantId)));
}

type EntityScopeRow = Partial<ChannelIdColumns> & {
  id: string;
  tenantId: string;
  organizationId: string;
  createdBy?: string | null;
  deletedAt?: Date | null;
};

/** The row's scope and ownership columns; null when the table has no `id` column or no such row exists. */
async function findEntityScope(tx: Tx, entityType: ProductEntityType, entityId: string): Promise<EntityScopeRow | null> {
  const table = toTableName(entityType);
  const existing = await getTableColumnNames({ var: { db: tx } }, { table });
  if (!existing.has('id')) return null;

  // Product tables hold `tenantId` and `organizationId` NOT NULL; `publishedAt` exists only on a type with drafts.
  const candidateKeys = ['createdBy', 'publishedAt', 'deletedAt'];
  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    candidateKeys.push(appConfig.entityIdColumnKeys[ancestor]);
  }
  // Read the host column: the engine refuses a bound type's row without it, and the relay edits no bound row.
  const binding = productBindingOf(entityType);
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

/** A socket's verdict: the document's scope read from its entity row, `denied` (close 4003) or `deleted` (4410). */
export type DocumentAuthorization = { scope: YjsDocScope } | 'denied' | 'deleted';

/**
 * Authorizes an edit like `getValidProduct(update)` does; the document's scope comes from the row, never the token.
 * A user who may not update the row gets `denied`, also for a soft-deleted row.
 * A row missing in the token's tenant gets `deleted`: the token proves the user could update it within its lifetime.
 * @throws MissingAncestorError if the resolved entity is missing a required ancestor id.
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

      // An archived channel closes the products homed in it or below, like `archiveCloses` in the API.
      if (await isUnderArchive(tx, entityType, entity)) return 'denied';

      // The row itself goes in as `fields`: without it, every row-derived grant ('own') fails closed.
      const row = rowToCheck(entityType, entity);

      // Collaborative editing confers no system-admin bypass, matching the backend materialize endpoint.
      const { allowed } = checkAccess({ actorId: userId, isSystemAdmin: false, bindings: memberships, scopes: null }, 'update', row);
      if (!allowed) return 'denied';
      if (entity.deletedAt) return 'deleted';

      return { scope: { entityType, entityId: entity.id, tenantId: entity.tenantId, organizationId: entity.organizationId } };
    },
    { includeDeleted: true },
  );
}
