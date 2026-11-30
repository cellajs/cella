import { sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { type DbOrTx, transactionOpenedWith } from '#/db/create-connection';
import { writeContextEmit } from '#/db/tenant-transaction-opening';
import { writeContextMessage } from '#/lib/write-context';

/** Transactions that already carry their write context: the opening emitted it, or a write in them did. */
const contextOpened = new WeakSet<DbOrTx>();

/** Marks `tx` as opened with its write context: a write inside it emits none. */
export const markContextOpened = (tx: DbOrTx): void => {
  contextOpened.add(tx);
};

/**
 * Runs the writes of a query function on a table the CDC worker records, with the write context that names who wrote
 * them. On a pool it opens a transaction whose opening emits the context. Inside a transaction it joins it, with no
 * savepoint, and emits the context into it when nothing has yet.
 */
export const writeTransaction = async <V extends DbContext['var'], T>(ctx: { var: V }, fn: (txCtx: { var: V }) => Promise<T>): Promise<T> => {
  const { db } = ctx.var;
  const message = contextOpened.has(db) ? null : await writeContextMessage();
  if ('$client' in db) {
    const opening = message ? `BEGIN; SELECT ${writeContextEmit(message)}` : 'BEGIN';
    return transactionOpenedWith(db, opening, (tx) => {
      contextOpened.add(tx);
      return fn({ var: { ...ctx.var, db: tx } });
    });
  }
  if (message) {
    await db.execute(sql.raw(`SELECT ${writeContextEmit(message)}`));
    contextOpened.add(db);
  }
  return fn(ctx);
};
