// review:unreviewed

import { and, eq, lt, max, sql, TransactionRollbackError } from 'drizzle-orm';
import type { YjsDocKey } from 'shared';
import type { YjsSeed } from 'shared/documents/yjs-seed';
import { chunks } from 'shared/utils/chunks';
import type { Tx } from '#/db/create-pg-connection';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import type { LogRow, YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { collectGarbage } from '#/modules/yjs/helpers/yjs-state';
import { type AppendResult, appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { retireYjsDocuments } from '#/modules/yjs/operations/retire-yjs-documents';
import { seedYjsDocument } from '#/modules/yjs/operations/seed-yjs-document';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { docWhere, findYjsDocument, findYjsDocumentSeedId, findYjsLog, logWhere } from '#/modules/yjs/yjs-queries';
import { db, withRlsTx } from './db';
import { logNotifier } from './log-notifier';

/** Runs `fn` in a tenant-scoped RLS transaction; queries also filter by organization id as defense in depth. */
function asSystem<T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withRlsTx(organizationId, fn);
}

/** Atomically reads the document base and log rows (oldest first), or null if absent. */
export async function findDocument(doc: YjsDocKey): Promise<YjsDocumentRead | null> {
  return asSystem(doc.organizationId, (tx) => findYjsDocument({ var: { db: tx } }, { doc }));
}

/** Idempotently seeds the document from its entity row; returns null without inserting if the entity is deleted. */
export async function seedDocument(doc: YjsDocKey, toSeed: (description: string | null) => YjsSeed): Promise<YjsDocumentRead | null> {
  return asSystem(doc.organizationId, (tx) => seedYjsDocument({ var: { db: tx } }, { doc, toSeed }));
}

/**
 * Appends an update under `seedId` and queues a log notice after commit.
 * @param maxHeldBytes Session byte estimate; exact DB size is checked only once this reaches the cap.
 * @param onLogged Invoked with the inserted row id before commit to suppress self-echo on notice arrival.
 */
export async function appendUpdate(
  doc: YjsDocKey,
  userId: string | null,
  payload: Uint8Array,
  seedId: string,
  maxHeldBytes: number,
  onLogged?: (id: number) => void,
): Promise<AppendResult> {
  const result = await asSystem(doc.organizationId, async (tx) => {
    const appended = await appendYjsUpdate({ var: { db: tx } }, { doc, update: payload, userId, seedId, maxHeldBytes });
    if (appended.status === 'appended') onLogged?.(appended.id);
    return appended;
  });
  if (result.status === 'appended') logNotifier.queue(doc, result.id);
  return result;
}

/** Reads log rows for `seedId` (oldest first) under a key-share lock, or null if deleted or reseeded. */
export async function findLog(doc: YjsDocKey, seedId: string): Promise<LogRow[] | null> {
  return asSystem(doc.organizationId, async (tx) => {
    const document = await findYjsDocumentSeedId({ var: { db: tx } }, { doc });
    return document?.seedId === seedId ? findYjsLog({ var: { db: tx } }, { doc }) : null;
  });
}

/** Matches `logIds` via a single array parameter to avoid Postgres's 65,535-parameter limit. */
const logIdsWhere = (logIds: number[]) => sql`${yjsUpdatesTable.id} = any(${sql.param(logIds)}::bigint[])`;

/** Outcome of folding log rows into the base state; `overlap` means another compaction deleted some rows first. */
export type FoldResult = 'ok' | 'retired' | 'reseeded' | 'overlap';

/** Updates the base state for `seedId` and deletes `logIds` atomically; rolls back with `overlap` if any row was already folded. */
export async function foldLog(doc: YjsDocKey, merged: Uint8Array, logIds: number[], seedId: string): Promise<FoldResult> {
  const state = collectGarbage(merged);
  try {
    return await asSystem(doc.organizationId, async (tx): Promise<FoldResult> => {
      const updated = await tx
        .update(yjsDocumentsTable)
        .set({ state: Buffer.from(state), updatedAt: sql`now()` })
        .where(and(docWhere(doc), eq(yjsDocumentsTable.seedId, seedId)))
        .returning({ entityId: yjsDocumentsTable.entityId });
      if (updated.length === 0) return (await findYjsDocumentSeedId({ var: { db: tx } }, { doc })) ? 'reseeded' : 'retired';
      if (logIds.length > 0) {
        const deleted = await tx
          .delete(yjsUpdatesTable)
          .where(and(logWhere(doc), logIdsWhere(logIds)))
          .returning({ id: yjsUpdatesTable.id });
        if (deleted.length < logIds.length) tx.rollback();
      }
      return 'ok';
    });
  } catch (err) {
    if (err instanceof TransactionRollbackError) return 'overlap';
    throw err;
  }
}

/** Permanently deletes unmergeable log rows. */
export async function discardLogRows(doc: YjsDocKey, logIds: number[]): Promise<void> {
  if (logIds.length === 0) return;
  await asSystem(doc.organizationId, async (tx) => {
    await tx.delete(yjsUpdatesTable).where(and(logWhere(doc), logIdsWhere(logIds)));
  });
}

/** Deletes a document's base and log rows and notifies all relays. */
export async function retireDocument(doc: YjsDocKey): Promise<void> {
  await asSystem(doc.organizationId, (tx) => retireYjsDocuments({ var: { db: tx } }, { entityType: doc.entityType, entityIds: [doc.entityId] }));
}

/** Result of stamping a document active: whether the row exists and its latest log id. */
export interface ActiveStamp {
  exists: boolean;
  lastLogId: number | null;
}

/** Updates `updatedAt` for orphan-sweep detection and returns the newest log row id without creating a row. */
export async function stampDocumentActive(doc: YjsDocKey): Promise<ActiveStamp> {
  return asSystem(doc.organizationId, async (tx) => {
    const stamped = await tx
      .update(yjsDocumentsTable)
      .set({ updatedAt: sql`now()` })
      .where(docWhere(doc))
      .returning({ entityId: yjsDocumentsTable.entityId });
    if (stamped.length === 0) return { exists: false, lastLogId: null };
    const [last] = await tx
      .select({ id: max(yjsUpdatesTable.id).mapWith(Number) })
      .from(yjsUpdatesTable)
      .where(logWhere(doc));
    return { exists: true, lastLogId: last?.id ?? null };
  });
}

/** Max tenants queried in parallel during an orphan sweep. */
const sweepTenantConcurrency = 4;

async function findOrphanedLogsOfTenant(organizationId: string, olderThanMs: number): Promise<YjsDocKey[]> {
  const cutoff = sql`now() - (${olderThanMs}::bigint * interval '1 millisecond')`;
  const sameDocument = sql`${yjsUpdatesTable.entityType} = ${yjsDocumentsTable.entityType}
              AND ${yjsUpdatesTable.entityId} = ${yjsDocumentsTable.entityId}
              AND ${yjsUpdatesTable.organizationId} = ${yjsDocumentsTable.organizationId}`;
  return asSystem(organizationId, (tx) =>
    tx
      .select({
        entityType: yjsDocumentsTable.entityType,
        entityId: yjsDocumentsTable.entityId,
        organizationId: yjsDocumentsTable.organizationId,
      })
      .from(yjsDocumentsTable)
      .where(
        and(
          eq(yjsDocumentsTable.organizationId, organizationId),
          lt(yjsDocumentsTable.updatedAt, cutoff),
          // Skip documents with recent log rows written by an active session on another relay.
          sql`EXISTS (
            SELECT 1 FROM ${yjsUpdatesTable}
            WHERE ${sameDocument}
          ) AND NOT EXISTS (
            SELECT 1 FROM ${yjsUpdatesTable}
            WHERE ${sameDocument}
              AND ${yjsUpdatesTable.createdAt} >= ${cutoff}
          )`,
        ),
      ),
  );
}

/** Returns documents across all tenants with uncompacted logs and no stamp or log row newer than `olderThanMs`. */
export async function findOrphanedLogs(olderThanMs: number): Promise<YjsDocKey[]> {
  // `tenants` has no RLS policy, allowing cross-tenant listing without a tenant transaction; a tenant's id is its organization's.
  const organizationIds = (await db.select({ id: tenantsTable.id }).from(tenantsTable)).map((row) => row.id);
  const orphaned: YjsDocKey[] = [];
  for (const batch of chunks(organizationIds, sweepTenantConcurrency)) {
    const perTenant = await Promise.all(batch.map((organizationId) => findOrphanedLogsOfTenant(organizationId, olderThanMs)));
    for (const rows of perTenant) orphaned.push(...rows);
  }
  return orphaned;
}
