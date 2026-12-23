// review:reviewed by:flipvanhaaren (2026-12-13, 9b730832)

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type AppChecks, type CheckResult, type RunOutcome, runBench } from '@cellajs/cli/bench';
import pg from 'pg';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';
import { authCookieName } from '#/modules/auth/core/general/helpers/cookie';
import { benchUuidPrefix } from '#/utils/bench-identity';
import { costPerRow, type PipelineSnapshot, pipelineFindings, settlePipeline, syncCounterFindings } from './cdc-checks';
import { baseUrl, dbUrl } from './config';
import { benchSignInStatus, healthUrls, isPostgresReady, isServiceHealthy } from './preflight';

/** Polls the services briefly for a stack that is still compiling; bench starts none itself. */
async function preflight(): Promise<void> {
  if (!(await isPostgresReady())) {
    const { hostname, port } = new URL(dbUrl);
    throw new Error(`postgres is not reachable at ${hostname}:${port}: start it with \`pnpm docker\`, or run with --isolated`);
  }
  const deadline = Date.now() + 15_000;
  for (const [name, url] of Object.entries(healthUrls)) {
    while (!(await isServiceHealthy(url))) {
      if (Date.now() >= deadline) throw new Error(`${name} is not reachable at ${url}: start the stack with \`pnpm dev\`, or run with --isolated`);
      await sleep(1000);
    }
  }
}

/** Runs `data-setup.ts` in a child process, which exits once the seeds are written. */
function seed(): Promise<void> {
  return new Promise((resolve, reject) => {
    const chunks: string[] = [];
    const child = spawn('tsx', [fileURLToPath(new URL('./data-setup.ts', import.meta.url))], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (data: Buffer) => chunks.push(data.toString()));
    child.stderr.on('data', (data: Buffer) => chunks.push(data.toString()));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`the bench seed exited with code ${code}\n${chunks.join('')}`))));
    child.on('error', reject);
  });
}

/** Bench user 0 signs in before anything is measured: with its cookie rejected, every scenario would time 401s. */
async function beforeAll(): Promise<void> {
  const status = await benchSignInStatus();
  if (status === 200) return;
  throw new Error(
    [
      `bench user 0 could not sign in: ${baseUrl}/me returned ${status ?? 'no response'}`,
      `  The cookie is named ${authCookieName('session')}, after config mode "${appConfig.mode}" (APP_MODE or NODE_ENV): the stack must run in that mode.`,
      '  It is signed with COOKIE_SECRET from .env: the stack must use the same one.',
    ].join('\n'),
  );
}

/** Clears password attempts and every budget counted per bench user: per-user limits span runs. */
async function clearRateLimits(): Promise<void> {
  const pool = new pg.Pool({ connectionString: dbUrl });
  try {
    await pool.query("DELETE FROM rate_limits WHERE key LIKE 'password_%' OR strpos(key, $1) > 0", [benchUuidPrefix]);
  } finally {
    await pool.end();
  }
}

/** Each scenario starts from cleared rate limits and a settled pipeline: only its own writes change anything. */
async function beforeEach(): Promise<PipelineSnapshot | null> {
  await clearRateLimits();
  const { snapshot } = await settlePipeline();
  return snapshot;
}

/** Checks what CDC made of a run; a run with rejected responses timed rejections and goes unchecked. */
async function afterEach({ counters, rejected, short }: RunOutcome, before: PipelineSnapshot | null | undefined): Promise<AppChecks> {
  if (!before || rejected) return { checks: [] };
  const written = counters['bench.rows_written'];
  const { snapshot: after, caughtUpMs } = await settlePipeline(written === undefined ? undefined : before.activities + written);
  if (caughtUpMs === null || !after) return { checks: [{ id: 'cdc', ok: false, text: 'CDC did not catch up within 60 s of the run' }] };

  const results: CheckResult[] = pipelineFindings(before, after, counters).map((text) => ({ id: 'cdc', ok: false, text }));
  const recorded = after.activities - before.activities;
  const cost = written === undefined ? null : costPerRow(before, after, written);
  if (results.length === 0 && (cost || recorded > 0)) {
    const perRow = cost ? ` = rows written, at ${cost.transactions} transactions and ${cost.walKb} kB of WAL a row` : '';
    results.push({
      id: 'cdc',
      ok: true,
      text: `CDC caught up in ${(caughtUpMs / 1000).toFixed(1)} s, activities +${recorded.toLocaleString('en-US')}${perRow}`,
    });
  }
  if (!short) {
    const counterFindings = await syncCounterFindings();
    if (counterFindings.length === 0) results.push({ id: 'sync-counters', ok: true, text: "CDC's sync counters match the tables" });
    else results.push(...counterFindings.map((text) => ({ id: 'sync-counters', ok: false, text })));
  }
  // The table of `--all` gives a column eight characters.
  if (!cost) return { checks: results };
  return { checks: results, columns: { 'CDC +s': (caughtUpMs / 1000).toFixed(1), 'Tx/row': cost.transactions, 'WAL/row': `${cost.walKb} kB` } };
}

await runBench({ target: baseUrl, preflight, seed, beforeAll, beforeEach, afterEach });
