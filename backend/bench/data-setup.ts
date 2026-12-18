// review:reviewed by:flipvanhaaren (2026-12-13, f4e2b32a)

import { resolve } from 'node:path';
import process from 'node:process';
import { clearBenchSeeds, loadBenchSeeds, writeBenchSeeds } from '@cellajs/cli/bench';
import pg from 'pg';
import { setMockContext } from '#/mocks';
import { benchUuidPrefix } from '#/utils/bench-identity';
import { dbUrl } from './config';

// Mock context so mockNanoid() calls use the 'lt-' prefix.
setMockContext('loadtest');

const seeds = await loadBenchSeeds(resolve(import.meta.dirname, 'seeds'));
const pool = new pg.Pool({ connectionString: dbUrl, statement_timeout: 60_000 });
try {
  // A seed run cleans first: seeding twice leaves the same rows.
  await clearBenchSeeds(pool, seeds, benchUuidPrefix);
  if (!process.argv.includes('--teardown')) {
    await writeBenchSeeds(pool, seeds);
    // Autovacuum of the tables a seed rewrote would run inside the next scenario and count in its figures.
    await pool.query('VACUUM (ANALYZE)');
  }
} finally {
  await pool.end();
}
