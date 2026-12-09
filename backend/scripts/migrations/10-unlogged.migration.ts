import { appUnloggedTables } from '#/db/product-tables.app';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** Regenerable tables converted to UNLOGGED. */
export const unloggedTables = ['rate_limits', ...appUnloggedTables];

/** Set back to LOGGED: a crash must empty neither `channel_counters` (the sync sequence) nor `product_counters`. */
export const loggedAgainTables = ['channel_counters', 'product_counters'];

/** A table already at its persistence is left as it is. */
async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Regenerable tables skip the WAL, and the sync books are logged.
${unloggedTables.map((t) => `ALTER TABLE ${t} SET UNLOGGED;`).join('\n')}
${loggedAgainTables.map((t) => `ALTER TABLE ${t} SET LOGGED;`).join('\n')}
`;

  return {
    tag: 'unlogged_setup',
    title: 'UNLOGGED tables',
    sql: migrationSql,
    notes: [`UNLOGGED tables: ${unloggedTables.join(', ')}`, `Logged again: ${loggedAgainTables.join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'UNLOGGED',
  produce: run,
};
