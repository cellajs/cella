// review:unreviewed

import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { type ProductEntityType, toTableName, type YjsDocKey, type YjsDocRef } from 'shared';
import type { DbContext } from '#/core/context';
import type { UserId } from '#/db/utils/ids';
import type { LogRow, YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { getIsoDate } from '#/utils/iso-date';

// No `#/env` and no pool in this module's files the relay imports: the relay passes its transaction as `ctx.var.db`.

/** Matches `(entity_type, entity_id)` scoped to the document's tenant for consistent reads with or without RLS. */
export const docWhere = ({ entityType, entityId, tenantId }: YjsDocKey) =>
  and(eq(yjsDocumentsTable.entityType, entityType), eq(yjsDocumentsTable.entityId, entityId), eq(yjsDocumentsTable.tenantId, tenantId));

/** The document's log rows, by the same key as `docWhere`. */
export const logWhere = ({ entityType, entityId, tenantId }: YjsDocKey) =>
  and(eq(yjsUpdatesTable.entityType, entityType), eq(yjsUpdatesTable.entityId, entityId), eq(yjsUpdatesTable.tenantId, tenantId));

/** The document's log, oldest first. */
export const findYjsLog = async (ctx: DbContext, { doc }: { doc: YjsDocKey }): Promise<LogRow[]> => {
  const rows = await ctx.var.db
    .select({ id: yjsUpdatesTable.id, payload: yjsUpdatesTable.payload, userId: yjsUpdatesTable.userId, createdAt: yjsUpdatesTable.createdAt })
    .from(yjsUpdatesTable)
    .where(logWhere(doc))
    .orderBy(asc(yjsUpdatesTable.id));
  return rows.map((row) => ({ ...row, payload: new Uint8Array(row.payload) }));
};

/** Reads base state and oldest-first log under FOR SHARE to serialize with compaction; returns null if missing or hidden by RLS. */
export const findYjsDocument = async (ctx: DbContext, { doc }: { doc: YjsDocKey }): Promise<YjsDocumentRead | null> => {
  const [document] = await ctx.var.db
    .select({ state: yjsDocumentsTable.state, seedId: yjsDocumentsTable.seedId })
    .from(yjsDocumentsTable)
    .where(docWhere(doc))
    .for('share');
  if (!document) return null;
  return { seedId: document.seedId, base: new Uint8Array(document.state), rows: await findYjsLog(ctx, { doc }) };
};

interface InsertYjsDocumentOpts {
  doc: YjsDocRef;
  /** The seed: the base state under a new seed id. */
  state: Uint8Array;
  /** The seed id, which a client that seeded the same state offline holds too. */
  seedId: string;
}

/** Inserts the document row unless a row exists: concurrent seeds on any relay or the API converge on the first. */
export const insertYjsDocument = async (ctx: DbContext, { doc, state, seedId }: InsertYjsDocumentOpts) => {
  const { entityType, entityId, tenantId, organizationId } = doc;
  await ctx.var.db
    .insert(yjsDocumentsTable)
    .values({ entityType, entityId, tenantId, organizationId, state: Buffer.from(state), seedId, updatedAt: getIsoDate() })
    .onConflictDoNothing({ target: [yjsDocumentsTable.entityType, yjsDocumentsTable.entityId] });
};

/** Returns the document's seed id (or undefined), holding FOR KEY SHARE so concurrent retirement waits. */
export const findYjsDocumentSeedId = async (ctx: DbContext, { doc }: { doc: YjsDocKey }) => {
  const rows = await ctx.var.db.select({ seedId: yjsDocumentsTable.seedId }).from(yjsDocumentsTable).where(docWhere(doc)).for('key share');
  return rows.at(0);
};

/** Returns the document's seed id and combined base + log byte size (scans all log rows), or undefined if missing. */
export const findYjsDocumentBytes = async (ctx: DbContext, { doc }: { doc: YjsDocKey }) => {
  // `octet_length` avoids loading payload bytes; bare columns in the subquery reference the log table.
  const logBytes = sql`(SELECT coalesce(sum(octet_length(${yjsUpdatesTable.payload})), 0) FROM ${yjsUpdatesTable} WHERE ${logWhere(doc)})`;
  const rows = await ctx.var.db
    .select({ seedId: yjsDocumentsTable.seedId, bytes: sql<number>`octet_length(${yjsDocumentsTable.state}) + ${logBytes}`.mapWith(Number) })
    .from(yjsDocumentsTable)
    .where(docWhere(doc));
  return rows.at(0);
};

interface InsertYjsUpdateOpts {
  doc: YjsDocRef;
  /** The seed id the update extends: the row is inserted only while the document holds it. */
  seedId: string;
  /** The sender, or null for an outside write. */
  userId: UserId | null;
  payload: Uint8Array;
}

/**
 * Inserts a log row if the document still holds `seedId`, locking the document FOR KEY SHARE against concurrent retirement.
 * @returns Current stored seed id (or null if missing) and inserted row id (or null if not inserted).
 */
export const insertYjsUpdate = async (ctx: DbContext, { doc, seedId, userId, payload }: InsertYjsUpdateOpts) => {
  const { entityType, entityId, tenantId, organizationId } = doc;
  const { rows } = await ctx.var.db.execute<{ seedId: string | null; id: string | null }>(sql`
    WITH document AS (
      SELECT seed_id FROM ${yjsDocumentsTable} WHERE ${docWhere(doc)} FOR KEY SHARE
    ), inserted AS (
      INSERT INTO ${yjsUpdatesTable} (entity_type, entity_id, tenant_id, organization_id, user_id, payload)
      SELECT ${entityType}, ${entityId}::uuid, ${tenantId}, ${organizationId}::uuid, ${userId}::uuid, ${Buffer.from(payload)}::bytea
      FROM document WHERE seed_id = ${seedId}::uuid
      RETURNING id
    )
    SELECT (SELECT seed_id FROM document) AS "seedId", (SELECT id FROM inserted) AS id`);
  const row = rows.at(0);
  if (!row) throw new Error('The append statement answered no row');
  return { seedId: row.seedId, id: row.id === null ? null : Number(row.id) };
};

interface FindOutsideWriteOpts {
  doc: YjsDocKey;
  /** Rows to pass over: the ones a merge already holds. */
  exceptIds: readonly number[];
}

/** One outside write (a row with no sender) of the document's log that `exceptIds` lacks; undefined when there is none. */
export const findOutsideWrite = async (ctx: DbContext, { doc, exceptIds }: FindOutsideWriteOpts) => {
  const rows = await ctx.var.db
    .select({ id: yjsUpdatesTable.id })
    .from(yjsUpdatesTable)
    .where(and(logWhere(doc), isNull(yjsUpdatesTable.userId), exceptIds.length > 0 ? notInArray(yjsUpdatesTable.id, [...exceptIds]) : undefined))
    .limit(1);
  return rows.at(0);
};

/** Deletes the document rows of these entities. */
export const deleteYjsDocuments = async (ctx: DbContext, { entityType, entityIds }: { entityType: ProductEntityType; entityIds: string[] }) =>
  ctx.var.db
    .delete(yjsDocumentsTable)
    .where(and(eq(yjsDocumentsTable.entityType, entityType), inArray(yjsDocumentsTable.entityId, entityIds)))
    .returning({ entityId: yjsDocumentsTable.entityId, tenantId: yjsDocumentsTable.tenantId });

/** Deletes the update log of these entities' documents. */
export const deleteYjsUpdates = async (ctx: DbContext, { entityType, entityIds }: { entityType: ProductEntityType; entityIds: string[] }) => {
  await ctx.var.db.delete(yjsUpdatesTable).where(and(eq(yjsUpdatesTable.entityType, entityType), inArray(yjsUpdatesTable.entityId, entityIds)));
};

const tableColumnsCache = new Map<string, Promise<Set<string>>>();

interface GetTableColumnNamesOpts {
  /** The table, by its database name. */
  table: string;
}

/** Column names of an app-declared table, cached per process: the relay imports no app-owned entity schema. */
export const getTableColumnNames = (ctx: DbContext, { table }: GetTableColumnNamesOpts): Promise<Set<string>> =>
  tableColumnsCache.getOrInsertComputed(table, () =>
    ctx.var.db
      .execute<{ column_name: string }>(
        sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table}`,
      )
      .then((result) => new Set(result.rows.map((row) => row.column_name)))
      .catch((err) => {
        tableColumnsCache.delete(table);
        throw err;
      }),
  );

/** Reads an entity description FOR SHARE after access verification (repeating RLS tenant/deleted filters); returns null if absent or deleted. */
export const findEntityDescription = async (ctx: DbContext, { doc }: { doc: YjsDocRef }) => {
  const table = toTableName(doc.entityType);
  const existing = await getTableColumnNames(ctx, { table });
  if (!existing.has('id')) return { description: null };

  const description = existing.has('description') ? sql.raw('"description"') : sql`NULL::text`;
  const inTenant = existing.has('tenant_id') ? sql` AND "tenant_id" = ${doc.tenantId}` : sql``;
  const notDeleted = existing.has('deleted_at') ? sql` AND "deleted_at" IS NULL` : sql``;
  const { rows } = await ctx.var.db.execute<{ description: string | null }>(
    sql`SELECT ${description} AS "description" FROM ${sql.raw(`"${table}"`)} WHERE "id" = ${doc.entityId}${inTenant}${notDeleted} FOR SHARE`,
  );
  return rows.at(0) ?? null;
};
