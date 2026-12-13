// review:flipvanhaaren status:reviewed (2026-12-13, 98d89a7c)

import pg from 'pg';
import { appConfig } from 'shared';
import { benchCookie } from './bench-user';
import { baseUrl, dbUrl } from './config';

// Yjs and MCP are left out: a stack without them must not block a run, even when its config enables them.
export const healthUrls = {
  backend: `${baseUrl}/health`,
  ...(appConfig.services.cdc.enabled !== false && { cdc: `http://localhost:${appConfig.services.cdc.port}/health` }),
} as const;

export async function isPostgresReady(): Promise<boolean> {
  const pool = new pg.Pool({ connectionString: dbUrl, connectionTimeoutMillis: 2000 });
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await pool.end();
  }
}

export async function isServiceHealthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

/** The status `/me` answers for bench user 0's seeded session cookie, or null when the request itself fails. */
export async function benchSignInStatus(): Promise<number | null> {
  try {
    const res = await fetch(`${baseUrl}/me`, { headers: { cookie: benchCookie(0) } });
    return res.status;
  } catch {
    return null;
  }
}
