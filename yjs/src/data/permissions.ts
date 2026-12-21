// review:unreviewed

import { and, eq, sql } from 'drizzle-orm';
import {
  appConfig,
  type Binding,
  type ChannelIdColumns,
  checkAccess,
  hierarchy,
  type ProductEntityType,
  rowToCheck,
  toColumnName,
  toTableName,
  type YjsDocRef,
} from 'shared';
import { channelTables } from '#/db/channel-tables.app';
import type { Tx } from '#/db/create-connection';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { getTableColumnNames } from '#/modules/yjs/yjs-queries';
import { withRlsTx } from './db';

/** Queries the user's memberships with an explicit tenant filter (table has no RLS policy). */
async function findMemberships(tx: Tx, { userId, tenantId }: { userId: string; tenantId: string }): Promise<Binding[]> {
  return tx
    .select({ channelType: membershipsTable.channelType, channelId: membershipsTable.channelId, role: membershipsTable.role })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.tenantId, tenantId)));
}

type EntityRow = Partial<ChannelIdColumns> & {
  id: string;
  tenantId: string;
  organizationId: string;
  createdBy?: string | null;
  deletedAt?: Date | null;
};

/** Reads an entity's tenant, ancestor, and ownership columns, or null if absent. */
async function findEntityRow(tx: Tx, entityType: ProductEntityType, entityId: string): Promise<EntityRow | null> {
  const table = toTableName(entityType);
  const existing = await getTableColumnNames({ var: { db: tx } }, { table });
  if (!existing.has('id')) return null;

  // Only select optional columns that exist on this entity table.
  const candidateKeys = ['createdBy', 'publishedAt', 'deletedAt'];
  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    candidateKeys.push(appConfig.entityIdColumnKeys[ancestor]);
  }
  const selectKeys = [...new Set(['id', 'tenantId', 'organizationId', ...candidateKeys.filter((key) => existing.has(toColumnName(key)))])];

  const projection = selectKeys.map((key) => `"${toColumnName(key)}" AS "${key}"`).join(', ');
  const { rows } = await tx.execute<EntityRow>(sql`SELECT ${sql.raw(projection)} FROM ${sql.raw(`"${table}"`)} WHERE "id" = ${entityId} LIMIT 1`);
  return rows[0] ?? null;
}

/** Returns true if any non-organization ancestor channel of the entity is archived. */
async function isUnderArchive(tx: Tx, entityType: ProductEntityType, entity: EntityRow): Promise<boolean> {
  for (const ancestor of hierarchy.resolveNonNullAncestors(entityType, entity)) {
    if (ancestor.id === entity.organizationId) continue;
    const { rows } = await tx.execute<{ archived: boolean }>(
      sql`SELECT archived FROM ${channelTables[ancestor.type]()} WHERE id = ${ancestor.id} LIMIT 1`,
    );
    if (rows[0]?.archived === true) return true;
  }
  return false;
}

/** Authorization outcome: resolved document reference, `denied` (4003), or `deleted` (4410). */
export type DocumentAuthorization = { doc: YjsDocRef } | 'denied' | 'deleted';

/**
 * Authorizes collaborative editing against the live entity row using the shared permission engine.
 * @throws MissingAncestorError if the entity row is missing a required ancestor id.
 */
export async function authorizeDocument(userId: string, requested: YjsDocRef): Promise<DocumentAuthorization> {
  const { entityType } = requested;
  return withRlsTx(
    requested.tenantId,
    async (tx): Promise<DocumentAuthorization> => {
      const [entity, memberships] = await Promise.all([
        findEntityRow(tx, entityType, requested.entityId),
        findMemberships(tx, { userId, tenantId: requested.tenantId }),
      ]);

      if (!entity) return 'deleted';
      // Verify tenant and organization even if RLS is bypassed.
      if (entity.tenantId !== requested.tenantId) return 'denied';
      if (entity.organizationId !== requested.organizationId) return 'denied';

      if (await isUnderArchive(tx, entityType, entity)) return 'denied';

      const row = rowToCheck(entityType, entity);

      const { allowed } = checkAccess({ actorId: userId, bindings: memberships, scopes: null }, 'update', row);
      if (!allowed) return 'denied';
      if (entity.deletedAt) return 'deleted';

      return { doc: { entityType, entityId: entity.id, tenantId: entity.tenantId, organizationId: entity.organizationId } };
    },
    { includeDeleted: true },
  );
}
