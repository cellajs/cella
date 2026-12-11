// review status:unreviewed

import '#/modules.app'; // composition root: register modules so seed writes fire their mutation handlers
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { appConfig } from 'shared';
import { setMockContext } from '#/mocks';
import { checkMark, durationSuffix } from '#/utils/console';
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

// A seed that refuses this database stops the run before the migrations write to it
for (const seed of toRun) {
  try {
    seed.precheck?.();
  } catch (error) {
    console.error(`Refusing seed "${seed.name}": ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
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
