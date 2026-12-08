import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SeedScript, SideEffectProducer } from './types';

/** Producers run in filename order: the numeric prefix of a `*.migration.ts` file sets its block's place. */
const migrationDir = join(import.meta.dirname, 'migrations');
const migrationFiles = readdirSync(migrationDir)
  .filter((f) => f.endsWith('.migration.ts'))
  .sort();

export const sideEffectProducers: SideEffectProducer[] = [];

for (const file of migrationFiles) {
  const mod = await import(`./migrations/${file.replace('.ts', '')}`);
  if (!mod.sideEffect) throw new Error(`Missing sideEffect export in migrations/${file}`);
  sideEffectProducers.push(mod.sideEffect);
}

/** Seeds run in filename order, set by the numeric prefix of each `*.seed.ts` file. */
const seedDir = join(import.meta.dirname, 'seeds');
const seedFiles = readdirSync(seedDir)
  .filter((f) => f.endsWith('.seed.ts'))
  .sort();

export const seedScripts: SeedScript[] = [];

for (const file of seedFiles) {
  const mod = await import(`./seeds/${file.replace('.ts', '')}`);
  if (!mod.seedConfig) throw new Error(`Missing seedConfig export in seeds/${file}`);
  seedScripts.push(mod.seedConfig);
}

export type SeedName = string;
