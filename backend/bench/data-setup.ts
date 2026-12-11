// review status:unreviewed

import { resolve } from 'node:path';
import process from 'node:process';
import { clearBenchSeeds, loadBenchSeeds, writeBenchSeeds } from '@cellajs/cli/bench';
import pg from 'pg';
import { setMockContext } from '#/mocks';
import { benchUuidPrefix } from '#/utils/bench-identity';
import { DB_URL } from './config';

// Mock context so mockNanoid() calls use the 'lt-' prefix.
setMockContext('loadtest');

const seeds = await loadBenchSeeds(resolve(import.meta.dirname, 'seeds'));
const pool = new pg.Pool({ connectionString: DB_URL, statement_timeout: 60_000 });
try {
  // A seed run cleans first: seeding twice leaves the same rows.
  await clearBenchSeeds(pool, seeds, benchUuidPrefix);
  if (!process.argv.includes('--teardown')) await writeBenchSeeds(pool, seeds);
} finally {
  await pool.end();
}
