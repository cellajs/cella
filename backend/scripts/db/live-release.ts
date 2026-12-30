// review:unreviewed

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { appConfig } from 'shared';
import { releaseHeader } from 'shared/api-constants';

const repoRoot = join(import.meta.dirname, '../../..');

/** The infra CLI writes this file when it installs production; an app without it has no database on an earlier release. */
const productionStackFile = 'cella/infra/Pulumi.production.yaml';

/** Runs git at the repository root and returns its output. */
export const git = (...args: string[]): string => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();

/**
 * The release production's database is on. A release tag alone does not tell: its deploy may have failed.
 * An outage does not block the release that repairs it: the newest tag stands in while production does not respond.
 * @returns A commit or a tag; undefined for an app without a production environment, or before its first release.
 */
export async function findLiveRelease(): Promise<string | undefined> {
  if (!existsSync(join(repoRoot, productionStackFile))) return undefined;
  const served = await fetchServedCommit();
  if (served) return served;
  // Production is installed before the first release is tagged, and its database is empty until that release deploys.
  if (!git('tag', '--merged', 'HEAD')) return undefined;
  const tag = git('describe', '--tags', '--abbrev=0');
  console.warn(`${appConfig.productionUrl} does not respond with its release: ${tag}, the newest release tag, stands in`);
  return tag;
}

/** Fetches the commit production serves; undefined when three requests return none. */
async function fetchServedCommit(): Promise<string | undefined> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) await sleep(5_000);
    const response = await fetch(`${appConfig.productionUrl}/api/health`, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    const release = response?.headers.get(releaseHeader);
    if (release && /^[0-9a-f]{40}$/.test(release)) return release;
  }
  return undefined;
}

/**
 * Checks that production's database can record a squashed history's baseline.
 * @param squashed - The newest folder of the history the baseline replaces.
 * @param baseline - The baseline's own folder, once it exists.
 * @throws When the live release holds neither folder: its database would stop at the migrate step of the next deploy.
 */
export async function requireLiveHistory(squashed: string, baseline?: string): Promise<void> {
  const live = await findLiveRelease();
  if (!live) return;
  const folders = git('ls-tree', '--name-only', `${live}:backend/drizzle`).split('\n');
  if (folders.includes(squashed) || (baseline && folders.includes(baseline))) return;
  throw new Error(`The live release ${live} does not hold the migration ${squashed}: squash the history once a release that holds it is deployed`);
}
