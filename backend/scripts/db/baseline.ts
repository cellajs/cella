// review:unreviewed

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const drizzleDir = join(import.meta.dirname, '../../drizzle');

/** The committed migration folders, oldest first. */
export const migrationFolders = () =>
  readdirSync(drizzleDir)
    .filter((name) => /^\d{14}_/.test(name))
    .sort();

export const migrationFile = (folder: string) => join(drizzleDir, folder, 'migration.sql');
export const migrationSql = (folder: string) => readFileSync(migrationFile(folder), 'utf8');

/** The first line of a squashed history's baseline, identifying the newest folder of the history it replaces. */
export const baselineLine = (squashed: string) =>
  `-- Baseline of ${squashed}: a database that applied that folder records this migration as applied.`;

/** The folder a baseline replaces, read from its first line; undefined for any other migration. */
export const squashedFolder = (migrationSql: string) => /^-- Baseline of (\S+):/.exec(migrationSql)?.[1];
