// review:unreviewed

import '#/modules.gen'; // composition root: register modules so seed writes fire their mutation handlers
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import { getSeedDb } from '#/db/db';
import { setMockContext } from '#/mocks';
import { checkMark, durationSuffix } from '#/utils/spinner';
import { migrateDatabase } from './db/migrate-database';
import type { SeedScript } from './types';

const isProduction = appConfig.mode === 'production';
const startedAt = performance.now();

// Seeded UUIDs get a '00000000-' prefix and nanoids a 'gen-' prefix.
setMockContext('script');

/** Seeds run in filename order, set by the numeric prefix of each `*.seed.ts` file. */
const seedFiles = readdirSync(join(import.meta.dirname, 'seeds'))
  .filter((file) => file.endsWith('.seed.ts'))
  .sort();
const seedScripts: SeedScript[] = [];
for (const file of seedFiles) {
  const { seedConfig } = await import(`./seeds/${file.replace('.ts', '')}`);
  if (!seedConfig) throw new Error(`Missing seedConfig export in seeds/${file}`);
  seedScripts.push(seedConfig);
}

// Runs the named seed (eg `pnpm seed init`), or every seed not marked `explicit`
const target = process.argv[2];
const seedNames = seedScripts.map((s) => s.name);

if (target && !seedNames.includes(target)) {
  console.error(`Unknown seed: "${target}". Available: ${seedNames.join(', ')}`);
  process.exit(1);
}

const toRun = target ? seedScripts.filter((s) => s.name === target) : seedScripts.filter((s) => !s.explicit);

// A seed that rejects this database stops the run before the migrations write to it
for (const seed of toRun) {
  try {
    seed.precheck?.();
  } catch (error) {
    console.error(`Rejecting seed "${seed.name}": ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}

const connectedSlot = target || isProduction ? undefined : await findConnectedSlot();
if (connectedSlot) {
  console.error(
    [
      'Rejecting the full seed: CDC is connected to this database and writes notifications of its own for every seeded row.',
      '  1. Stop `pnpm dev`',
      `  2. Drop the slot, or the next CDC start replays the seeded rows: SELECT pg_drop_replication_slot('${connectedSlot}')`,
      '  3. Run `pnpm seed` again',
      'A seed run by name (`pnpm seed <name>`) is not rejected.',
    ].join('\n'),
  );
  process.exit(1);
}

const migrateStartedAt = performance.now();
await migrateDatabase();
console.info(`${checkMark} Migrations applied${durationSuffix(migrateStartedAt)}`);

for (const seed of toRun) {
  if (isProduction && !seed.allowProduction) {
    console.info(`Skipping seed "${seed.name}": not allowed in production.`);
    continue;
  }

  try {
    await seed.run();
  } catch (error) {
    console.error(`Error running seed: ${seed.name}`, error);
    process.exit(1);
  }
}

console.info(`${checkMark} Seed finished${durationSuffix(startedAt)}`);

/** The replication slot a running CDC reads this database through, under any `CDC_SLOT_NAME`; undefined when none does. */
async function findConnectedSlot(): Promise<string | undefined> {
  const { rows } = await getSeedDb().execute<{ name: string }>(
    sql`SELECT slot_name AS name FROM pg_replication_slots WHERE slot_type = 'logical' AND active AND database = current_database()`,
  );
  return rows.at(0)?.name;
}
