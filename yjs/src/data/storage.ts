import { and, eq, inArray, lt, max, sql, TransactionRollbackError } from 'drizzle-orm';
import type { YjsDocKey, YjsDocScope } from 'shared';
import type { YjsSeed } from 'shared/documents/yjs-seed';
import { chunks } from 'shared/utils/chunks';
import type { Tx } from '#/db/create-connection';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import type { LogRow, YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { collectGarbage } from '#/modules/yjs/helpers/yjs-state';
import { type AppendResult, appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { retireYjsDocuments } from '#/modules/yjs/operations/retire-yjs-documents';
import { seedYjsDocument } from '#/modules/yjs/operations/seed-yjs-document';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { docWhere, findYjsDocument, findYjsDocumentGeneration, findYjsLog, logWhere } from '#/modules/yjs/yjs-queries';
import { db, withRlsTx } from './db';
import { logNotifier } from './log-notifier';

/**
 * Runs `fn` as the system in the document's tenant, and every query also filters on its tenant id: with RLS bypassed,
 * the results stay the same. Both tables fail closed: a query without a tenant context returns zero rows and no error.
 */
function asSystem<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withRlsTx(tenantId, fn);
}

/** The row and its log, oldest first, in one read a compaction cannot split; null when never seeded or retired. */
export async function findDocument(doc: YjsDocKey): Promise<YjsDocumentRead | null> {
  return asSystem(doc.tenantId, (tx) => findYjsDocument({ var: { db: tx } }, { doc }));
}

/**
 * Seeds the document from its entity row; concurrent seeds on any relay or the API converge on the first.
 * Null, with nothing inserted, when the entity has no live row: a deleted entity's document must not come back.
 */
export async function seedDocument(scope: YjsDocScope, toSeed: (description: string | null) => YjsSeed): Promise<YjsDocumentRead | null> {
  return asSystem(scope.tenantId, (tx) => seedYjsDocument({ var: { db: tx } }, { doc: scope, toSeed }));
}

/**
 * Logs an update under `generation` only while that document row exists, and announces the row after the commit.
 * The insert commits before this resolves, ahead of any broadcast; concurrent appends never overwrite each other.
 * `onLogged` gets the row id before the commit: the session counts the row as relayed before its notice arrives.
 */
export async function appendUpdate(
  scope: YjsDocScope,
  userId: string | null,
  payload: Uint8Array,
  generation: string,
  onLogged?: (id: number) => void,
): Promise<AppendResult> {
  const result = await asSystem(scope.tenantId, async (tx) => {
    const appended = await appendYjsUpdate({ var: { db: tx } }, { doc: scope, update: payload, userId, generation, notify: false });
    if (appended.status === 'appended') onLogged?.(appended.id);
    return appended;
  });
  if (result.status === 'appended') logNotifier.queue(scope, result.id);
  return result;
}

/** The log of `generation`, oldest first, under a key-share lock against retirement; null once retired or reseeded. */
export async function findLog(doc: YjsDocKey, generation: string): Promise<LogRow[] | null> {
  return asSystem(doc.tenantId, async (tx) => {
    const document = await findYjsDocumentGeneration({ var: { db: tx } }, { doc });
    return document?.generation === generation ? findYjsLog({ var: { db: tx } }, { doc }) : null;
  });
}

/** How a fold ended: written, the document retired or reseeded since the read, or another compaction took its rows. */
export type FoldResult = 'ok' | 'retired' | 'reseeded' | 'overlap';

/**
 * Writes the merge as the base of `generation`, then deletes the merged log rows; a second fold waits on the row lock.
 * The document row is locked before the log rows, in the order a retirement locks them.
 * `overlap` rolls back: another fold took some of those rows, and its base may hold rows this merge lacks.
 */
export async function foldLog(doc: YjsDocKey, merged: Uint8Array, logIds: number[], generation: string): Promise<FoldResult> {
  const state = collectGarbage(merged);
  try {
    return await asSystem(doc.tenantId, async (tx): Promise<FoldResult> => {
      const updated = await tx
        .update(yjsDocumentsTable)
        .set({ state: Buffer.from(state), updatedAt: sql`now()` })
        .where(and(docWhere(doc), eq(yjsDocumentsTable.generation, generation)))
        .returning({ entityId: yjsDocumentsTable.entityId });
      if (updated.length === 0) return (await findYjsDocumentGeneration({ var: { db: tx } }, { doc })) ? 'reseeded' : 'retired';
      if (logIds.length > 0) {
        const deleted = await tx
          .delete(yjsUpdatesTable)
          .where(and(logWhere(doc), inArray(yjsUpdatesTable.id, logIds)))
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

/** Deletes log rows no merge accepts, so they never block the document again. */
export async function discardLogRows(doc: YjsDocKey, logIds: number[]): Promise<void> {
  if (logIds.length === 0) return;
  await asSystem(doc.tenantId, async (tx) => {
    await tx.delete(yjsUpdatesTable).where(and(logWhere(doc), inArray(yjsUpdatesTable.id, logIds)));
  });
}

/** Retires the document of an entity found gone: base and log go, and every relay hears of the retirement. */
export async function retireDocument(doc: YjsDocKey): Promise<void> {
  await asSystem(doc.tenantId, (tx) => retireYjsDocuments({ var: { db: tx } }, { entityType: doc.entityType, entityIds: [doc.entityId] }));
}

/** Whether the document row exists (retirement deletes it), and the newest log row id. */
export interface LiveStamp {
  exists: boolean;
  lastLogId: number | null;
}

/** Stamps the document row live, so no sweep takes it for an orphan, and reads its newest log row. Creates no row. */
export async function stampDocumentLive(doc: YjsDocKey): Promise<LiveStamp> {
  return asSystem(doc.tenantId, async (tx) => {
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

/** Tenants swept concurrently; bounds the sweep's query fan-out on large installs. */
const sweepTenantConcurrency = 4;

async function findStaleDocumentsOfTenant(tenantId: string, olderThanMs: number): Promise<YjsDocScope[]> {
  const cutoff = sql`now() - (${olderThanMs}::bigint * interval '1 millisecond')`;
  const sameDocument = sql`${yjsUpdatesTable.entityType} = ${yjsDocumentsTable.entityType}
              AND ${yjsUpdatesTable.entityId} = ${yjsDocumentsTable.entityId}
              AND ${yjsUpdatesTable.tenantId} = ${yjsDocumentsTable.tenantId}`;
  return asSystem(tenantId, (tx) =>
    tx
      .select({
        entityType: yjsDocumentsTable.entityType,
        entityId: yjsDocumentsTable.entityId,
        tenantId: yjsDocumentsTable.tenantId,
        organizationId: yjsDocumentsTable.organizationId,
      })
      .from(yjsDocumentsTable)
      .where(
        and(
          eq(yjsDocumentsTable.tenantId, tenantId),
          lt(yjsDocumentsTable.updatedAt, cutoff),
          // A log row younger than the cutoff means the session is live on another relay generation.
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

/** Documents of every tenant with an uncompacted log, and no row stamp or log row younger than `olderThanMs`. */
export async function findStaleDocuments(olderThanMs: number): Promise<YjsDocScope[]> {
  // `tenants` sits outside RLS, so the relay's role lists it without context.
  const tenantIds = (await db.select({ id: tenantsTable.id }).from(tenantsTable)).map((row) => row.id);
  const stale: YjsDocScope[] = [];
  for (const batch of chunks(tenantIds, sweepTenantConcurrency)) {
    const perTenant = await Promise.all(batch.map((tenantId) => findStaleDocumentsOfTenant(tenantId, olderThanMs)));
    for (const rows of perTenant) stale.push(...rows);
  }
  return stale;
}
