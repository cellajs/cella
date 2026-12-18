// review:unreviewed

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { baselineLine } from './migrations/baseline';
import { generateSideEffects } from './migrations/combine-side-effects';
import type { SideEffectProducer } from './types';

// pnpm 11 hands the `--` of `pnpm generate -- --hints ...` on to the script, and drizzle-kit refuses it as an option.
const args = process.argv.slice(2).filter((arg, index) => index > 0 || arg !== '--');
const squash = args.includes('--squash');
const drizzleKitArgs = squash ? [...args.filter((arg) => arg !== '--squash'), '--name', 'baseline'] : args;

const drizzleDir = join(import.meta.dirname, '..', 'drizzle');
const migrationFolders = () =>
  readdirSync(drizzleDir)
    .filter((name) => /^\d{14}_/.test(name))
    .sort();

// `--squash` replaces the history with one baseline: every folder goes, and drizzle-kit generates the whole schema anew.
const squashed = squash ? migrationFolders().at(-1) : undefined;
if (squash && !squashed) {
  console.error('Nothing to squash: drizzle/ holds no migration folder');
  process.exit(1);
}
if (squashed) for (const folder of migrationFolders()) rmSync(join(drizzleDir, folder), { recursive: true });

// Under tsx, which resolves the `#/` path aliases while drizzle-kit scans the schema.
const drizzleKit = spawnSync('tsx', ['node_modules/drizzle-kit/bin.js', 'generate', '--config', 'drizzle.config.ts', ...drizzleKitArgs], {
  stdio: 'inherit',
});
if (drizzleKit.status !== 0) {
  console.error(`Generation failed: drizzle-kit exited with code ${drizzleKit.status}`);
  process.exit(1);
}

// The migrate step reads this line: a database that applied the replaced history records the baseline without running it.
if (squashed) {
  const baselineFile = join(drizzleDir, migrationFolders()[0], 'migration.sql');
  writeFileSync(baselineFile, `${baselineLine(squashed)}\n${readFileSync(baselineFile, 'utf8')}`);
  console.info(`Squashed the history through ${squashed} into ${migrationFolders()[0]}`);
}

/** Producers run in filename order: the numeric prefix of a `*.migration.ts` file sets its block's place. */
const migrationFiles = readdirSync(join(import.meta.dirname, 'migrations'))
  .filter((file) => file.endsWith('.migration.ts'))
  .sort();
const producers: SideEffectProducer[] = [];
for (const file of migrationFiles) {
  const { sideEffect } = await import(`./migrations/${file.replace('.ts', '')}`);
  if (!sideEffect) throw new Error(`Missing sideEffect export in migrations/${file}`);
  producers.push(sideEffect);
}

// The side effects come second: their producers read the tables the schema diff was made from.
await generateSideEffects(producers);
