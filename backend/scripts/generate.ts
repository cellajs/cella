import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { generateSideEffects } from './migrations/combine-side-effects';
import type { SideEffectProducer } from './types';

// pnpm 11 hands the `--` of `pnpm generate -- --hints ...` on to the script, and drizzle-kit refuses it as an option.
const args = process.argv.slice(2);
const drizzleKitArgs = args[0] === '--' ? args.slice(1) : args;

// Under tsx, which resolves the `#/` path aliases while drizzle-kit scans the schema.
const drizzleKit = spawnSync('tsx', ['node_modules/drizzle-kit/bin.js', 'generate', '--config', 'drizzle.config.ts', ...drizzleKitArgs], {
  stdio: 'inherit',
});
if (drizzleKit.status !== 0) {
  console.error(`Generation failed: drizzle-kit exited with code ${drizzleKit.status}`);
  process.exit(1);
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

// The side-effects folder comes second: it must apply after the schema diff.
await generateSideEffects(producers);
