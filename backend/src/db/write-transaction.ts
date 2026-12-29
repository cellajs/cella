// review:unreviewed

import { sql } from 'drizzle-orm';
import { provenancePrefix } from 'shared/sync/replication-constants';
import type { DbContext } from '#/core/context';
import { type DbOrTx, transactionOpenedWith } from '#/db/create-pg-connection';
import { writeProvenanceEmit } from '#/db/tenant-transaction-opening';
import { writeProvenanceMessage } from '#/lib/write-provenance';

/** Transactions that already carry their provenance: the opening emitted it, or a write in them did. */
const provenanceOpened = new WeakSet<DbOrTx>();

/** Records that `tx` opened with its provenance: a write inside it emits none. */
export const noteProvenanceOpened = (tx: DbOrTx): void => {
  provenanceOpened.add(tx);
};

/** Runs `fn` with the provenance that tells CDC who wrote; joins an open transaction without a savepoint. */
export const writeTransaction = async <V extends DbContext['var'], T>(ctx: { var: V }, fn: (txCtx: { var: V }) => Promise<T>): Promise<T> => {
  const { db } = ctx.var;
  const message = provenanceOpened.has(db) ? null : await writeProvenanceMessage();
  if ('$client' in db) {
    const opening = message ? `BEGIN; SELECT ${writeProvenanceEmit(message)}` : 'BEGIN';
    return transactionOpenedWith(db, opening, (tx) => {
      provenanceOpened.add(tx);
      return fn({ var: { ...ctx.var, db: tx } });
    });
  }
  if (message) {
    // Bound, not in the text: a query span exports the text.
    await db.execute(sql`SELECT pg_logical_emit_message(true, ${provenancePrefix}, ${message})`);
    provenanceOpened.add(db);
  }
  return fn(ctx);
};
