process.env.NODB = 'true';

import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkMark, crossMark } from '#/utils/console';

const MANIFEST_PATH = resolve(import.meta.dirname, '../openapi.manifest.json');

// Relative to the repo root and broad on purpose: an extra regeneration is safe, a missed change is not.
const OPENAPI_RELEVANT_PATHS = ['backend/src/', 'shared/src/', 'shared/config/'];

/** Fingerprint of committed content plus uncommitted diff for the relevant paths */
function getGitFingerprint(): string | null {
  try {
    const cwd = resolve(import.meta.dirname, '../..');
    const hash = createHash('sha256');
    // Hash each committed tree too: a diff against HEAD alone misses commits that arrive by pull or merge.
    for (const path of OPENAPI_RELEVANT_PATHS) {
      const tree = execSync(`git rev-parse HEAD:./${path.replace(/\/$/, '')}`, { cwd, encoding: 'utf-8' });
      hash.update(tree);
    }
    const paths = OPENAPI_RELEVANT_PATHS.join(' ');
    const diff = execSync(`git diff --no-color HEAD -- ${paths}`, {
      cwd,
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
    });
    return hash.update(diff).digest('hex').slice(0, 16);
  } catch {
    // Git not available or not a git repo - always regenerate
    return null;
  }
}

function loadCachedDiffHash(): string | null {
  try {
    if (!existsSync(MANIFEST_PATH)) return null;
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'));
    return manifest.diffHash ?? null;
  } catch {
    return null;
  }
}

function canSkipGeneration(): { skip: boolean; reason: string; hash: string | null } {
  if (process.argv.includes('--force')) {
    return { skip: false, reason: 'force flag', hash: null };
  }

  const currentHash = getGitFingerprint();
  if (currentHash === null) {
    return { skip: false, reason: 'git not available', hash: null };
  }

  const cachedHash = loadCachedDiffHash();
  if (!cachedHash) {
    return { skip: false, reason: 'no cache', hash: currentHash };
  }

  if (cachedHash === currentHash) {
    return { skip: true, reason: 'no changes', hash: currentHash };
  }

  return { skip: false, reason: 'files changed', hash: currentHash };
}

/** `NODB` keeps generation off the database; a run without `--force` skips when no relevant file changed. */
(async () => {
  const startTime = performance.now();

  const { skip, reason, hash } = canSkipGeneration();
  if (skip) {
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
    console.info(`${checkMark} OpenAPI generation skipped: ${reason} (${elapsed}s)`);
    process.exit(0);
  }

  try {
    const [{ baseApp: app }, { registerOpenApiDocs, writeOpenApiCache }] = await Promise.all([
      import('#/routes'),
      import('#/core/openapi-registration'),
    ]);

    await writeOpenApiCache(registerOpenApiDocs(app));

    // The manifest is gitignored; the next run compares its `diffHash`.
    writeFileSync(MANIFEST_PATH, JSON.stringify({ ...(hash && { diffHash: hash }), generatedAt: new Date().toISOString() }, null, 2));

    const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
    console.info(`${checkMark} OpenAPI generation complete (${elapsed}s)`);
    process.exit(0);
  } catch (err) {
    // Fail: a fall-back to an existing cache lets a stale spec reach `pnpm check` and the commit hook.
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
    console.error(`${crossMark} Failed to generate OpenAPI cache (${elapsed}s)`);
    console.error(err instanceof Error ? err.stack || err.message : err);
    process.exit(1);
  }
})();
