// review:unreviewed

import { and, eq, getColumns, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appConfig, type Binding, type CheckableRow, checkAccess, hierarchy, type ProductEntityType, rowToCheck, type YjsDocRef } from 'shared';
import { channelTables } from '#/db/channel-tables.app';
import type { Tx } from '#/db/create-connection';
import { productTables } from '#/db/product-tables.app';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { withRlsTx } from './db';

/** Queries the user's memberships with an explicit tenant filter (table has no RLS policy). */
async function findMemberships(tx: Tx, { userId, tenantId }: { userId: string; tenantId: string }): Promise<Binding[]> {
  return tx
    .select({ channelType: membershipsTable.channelType, channelId: membershipsTable.channelId, role: membershipsTable.role })
    .from(membershipsTable)
    .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.tenantId, tenantId)));
}

type EntityRow = CheckableRow & { tenantId: string; organizationId: string; deletedAt: string | null };

/** Reads the columns the permission engine checks (tenant, ancestors, creator, draft and tombstone state), or null if absent. */
async function findEntityRow(tx: Tx, entityType: ProductEntityType, entityId: string): Promise<EntityRow | null> {
  const table = productTables[entityType]();
  const columns: Record<string, AnyPgColumn | undefined> = getColumns(table);
  // Not every product drafts or sits below every ancestor: these columns are selected where the table has them
  const optionalKeys = ['publishedAt', ...hierarchy.getOrderedAncestors(entityType).map((ancestor) => appConfig.entityIdColumnKeys[ancestor])];
  const optional = Object.fromEntries(optionalKeys.flatMap((key) => (columns[key] ? [[key, columns[key]]] : [])));
  const rows = await tx
    .select({
      ...optional,
      id: table.id,
      tenantId: table.tenantId,
      organizationId: table.organizationId,
      createdBy: table.createdBy,
      deletedAt: table.deletedAt,
    })
    .from(table)
    .where(eq(table.id, entityId))
    .limit(1);
  return rows.at(0) ?? null;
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
