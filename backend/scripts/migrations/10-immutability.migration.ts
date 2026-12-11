// review status:unreviewed

import {
  adminOnlyTruncateTriggerName,
  adminOnlyWriteTriggerName,
  allAdminOnlyWriteTables,
  allImmutabilityFunctionsSQL,
  allImmutabilityTables,
  immutableKeysTriggerName,
} from '#/db/immutability-triggers';
import type { SideEffectBlock, SideEffectProducer } from '../types';

async function run(): Promise<SideEffectBlock> {
  const functionsSql = allImmutabilityFunctionsSQL.join('\n--> statement-breakpoint\n');

  const immutableKeysTriggers = allImmutabilityTables.map(({ tableName, functionName }) => {
    const triggerName = immutableKeysTriggerName(tableName);
    return `DROP TRIGGER IF EXISTS ${triggerName} ON ${tableName};
CREATE TRIGGER ${triggerName} BEFORE UPDATE ON ${tableName} FOR EACH ROW EXECUTE FUNCTION ${functionName}();`;
  });

  // A TRUNCATE fires no row trigger, so a statement trigger runs the same check.
  const adminOnlyWriteTriggers = allAdminOnlyWriteTables.map(({ tableName, functionName }) => {
    const triggerName = adminOnlyWriteTriggerName(tableName);
    const truncateTriggerName = adminOnlyTruncateTriggerName(tableName);
    return `DROP TRIGGER IF EXISTS ${triggerName} ON ${tableName};
CREATE TRIGGER ${triggerName} BEFORE INSERT OR UPDATE OR DELETE ON ${tableName} FOR EACH ROW EXECUTE FUNCTION ${functionName}();
DROP TRIGGER IF EXISTS ${truncateTriggerName} ON ${tableName};
CREATE TRIGGER ${truncateTriggerName} BEFORE TRUNCATE ON ${tableName} FOR EACH STATEMENT EXECUTE FUNCTION ${functionName}();`;
  });

  const migrationSql = `-- Identity columns stay fixed after a row's insert, and only the owner writes the admin-only tables.
${functionsSql}
--> statement-breakpoint
${[...immutableKeysTriggers, ...adminOnlyWriteTriggers].join('\n')}
`;

  return {
    tag: 'immutability_setup',
    title: 'Immutability triggers, identity columns, write guards',
    sql: migrationSql,
    notes: [
      `Protected tables: ${allImmutabilityTables.map((t) => t.tableName).join(', ')}`,
      `Admin-only writes: ${allAdminOnlyWriteTables.map((t) => t.tableName).join(', ')}`,
    ],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Immutability',
  produce: run,
};
