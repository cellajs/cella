// review:flipvanhaaren status:reviewed (2026-12-12, 675dad48)

import { resolve } from 'node:path';
import { runReviewCheck, runReviewHook } from '@cellajs/cli/review';

const repoRoot = resolve(import.meta.dirname, '../..');
const paths = process.argv.slice(2);

// lefthook passes the staged files; `pnpm check` passes `--check`.
process.exitCode = paths.includes('--check') ? await runReviewCheck(repoRoot) : await runReviewHook(repoRoot, paths);
