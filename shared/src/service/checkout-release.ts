// review status:unreviewed

import { execFileSync } from 'node:child_process';

/**
 * The release of a process or a frontend build without `RELEASE_SHA`, which an image always sets.
 * @returns The full commit hash, or `unknown` outside a git checkout.
 */
export function checkoutRelease(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}
