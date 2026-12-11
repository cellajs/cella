// review status:unreviewed

import { appUnloggedTables } from '#/db/product-tables.app';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** Regenerable tables converted to UNLOGGED. */
export const unloggedTables = ['rate_limits', ...appUnloggedTables];

/** A table already unlogged is left as it is. */
async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Regenerable tables skip the WAL.
${unloggedTables.map((t) => `ALTER TABLE ${t} SET UNLOGGED;`).join('\n')}
`;

  return {
    tag: 'unlogged_setup',
    title: 'UNLOGGED tables',
    sql: migrationSql,
    notes: [`UNLOGGED tables: ${unloggedTables.join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'UNLOGGED',
  produce: run,
};
