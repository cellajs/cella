// review:unreviewed

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The one file `pnpm generate` writes the side effects to, beside the migration folders. */
export const sideEffectsFile = 'side-effects.sql';

/** The start of the side effects' migration name, which its SQL's hash ends. */
export const sideEffectsNamePrefix = 'side_effects_';

/**
 * The side effects as a migration named by its SQL: drizzle runs a name once, so they run when their SQL changed.
 * @returns undefined for a folder without the file.
 */
export function readSideEffects(migrationsFolder: string): { name: string; hash: string; sql: string[] } | undefined {
  const file = join(migrationsFolder, sideEffectsFile);
  if (!existsSync(file)) return undefined;
  const query = readFileSync(file, 'utf8');
  const hash = createHash('sha256').update(query).digest('hex');
  return { name: `${sideEffectsNamePrefix}${hash.slice(0, 16)}`, hash, sql: query.split('--> statement-breakpoint') };
}
