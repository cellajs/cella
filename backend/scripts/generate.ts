// review:unreviewed

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pc from 'picocolors';
import { baselineLine, squashedFolder } from './migrations/baseline';
import { generateSideEffects } from './migrations/combine-side-effects';
import type { SideEffectProducer } from './types';

// pnpm 11 hands the `--` of `pnpm generate -- --hints ...` on to the script, and drizzle-kit rejects it as an option.
const args = process.argv.slice(2).filter((arg, index) => index > 0 || arg !== '--');
const squash = args.includes('--squash');
const drizzleKitArgs = squash ? [...args.filter((arg) => arg !== '--squash'), '--name', 'baseline'] : args;

const drizzleDir = join(import.meta.dirname, '..', 'drizzle');
const migrationFolders = () =>
  readdirSync(drizzleDir)
    .filter((name) => /^\d{14}_/.test(name))
    .sort();
const migrationSql = (folder: string) => readFileSync(join(drizzleDir, folder, 'migration.sql'), 'utf8');

// `--squash` replaces the history with one baseline: every folder goes, and drizzle-kit generates the whole schema anew.
const newest = squash ? migrationFolders().at(-1) : undefined;
if (squash && !newest) {
  console.error('Nothing to squash: drizzle/ holds no migration folder');
  process.exit(1);
}
// A second squash identifies the folder the first baseline replaced: a database that applied the history holds that one.
const squashed = newest && (squashedFolder(migrationSql(newest)) ?? newest);
if (squashed) for (const folder of migrationFolders()) rmSync(join(drizzleDir, folder), { recursive: true });
const foldersBefore = new Set(migrationFolders());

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

/** What a statement drops or loosens, by the first pattern it matches; a type change may also widen. */
const looseningPatterns: [pattern: RegExp, effect: string][] = [
  [/\bDROP TABLE\b/i, 'drops a table'],
  [/\bDROP COLUMN\b/i, 'drops a column'],
  // Drizzle Kit writes a changed CHECK as one statement that drops and adds it under one name.
  [/\bDROP CONSTRAINT "([^"]+)", ADD CONSTRAINT "\1" CHECK\b/i, 'changes a CHECK, which a wider one loosens'],
  [/\bDROP CONSTRAINT\b/i, 'drops a constraint'],
  [/\bDROP INDEX\b/i, 'drops an index, a unique key when it is unique'],
  [/\bDROP POLICY\b/i, 'drops a policy'],
  [/\bALTER POLICY\b/i, 'changes a policy'],
  [/\bSET DATA TYPE\b/i, 'changes a type, which a narrower one cuts'],
  [/\bDROP NOT NULL\b/i, 'lets a column hold null'],
  [/\b(DISABLE|NO FORCE) ROW LEVEL SECURITY\b/i, 'turns row-level security off'],
  [/\b(DISABLE|DROP) TRIGGER\b/i, 'turns a trigger off'],
  [/\bDELETE FROM\b|^TRUNCATE\b/i, 'deletes rows'],
];

/** Reads one statement on one line, its comments taken out: a comment that describes a drop drops nothing. */
const looseningOf = (statement: string) => looseningPatterns.find(([pattern]) => pattern.test(statement))?.[1];

// Printed only: a reader decides whether each one belongs in the release.
const looseningStatements = migrationFolders()
  .filter((folder) => !foldersBefore.has(folder))
  .flatMap((folder) =>
    migrationSql(folder)
      .split('--> statement-breakpoint')
      .map((statement) => statement.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim())
      .map((statement) => ({ folder, statement, effect: looseningOf(statement) })),
  )
  .filter(({ effect }) => effect);
if (looseningStatements.length) {
  console.warn(pc.yellow(pc.bold('\nStatements that drop data or loosen a protection: read each before the folder is committed')));
  for (const { folder, statement, effect } of looseningStatements) console.warn(`  ${folder}: ${effect}: ${statement.slice(0, 200)}`);
}
