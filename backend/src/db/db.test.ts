import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import { appConfig, type ConfigMode } from 'shared';
import { testDatabaseUrl } from 'shared/testing/test-db';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { createPgConnection } from '#/db/create-connection';
import { getAdminDb, getSeedDb } from '#/db/db';
import { workDeclared } from '#/lib/jobs';
import { runWithLogContext } from '#/utils/logger';
import '#/modules.app'; // composition root: registers the retention job
import { overrideConfig } from '../../tests/fixtures';

/**
 * Runs one query binding a fresh value on a pool built with `debug` while the app runs in `mode`, as the API and both
 * workers build theirs, and reports whether stdout received the value.
 */
async function printsBoundValue(mode: ConfigMode, debug: boolean): Promise<boolean> {
  const restoreMode = overrideConfig(appConfig, { mode });
  const db = createPgConnection(testDatabaseUrl, { max: 1, debug });
  restoreMode();

  const value = `bound-${randomUUID()}`;
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await db.execute(sql`select ${value}::text`);
    return stdout.mock.calls.some((args) => args.join(' ').includes(value));
  } finally {
    stdout.mockRestore();
    await (db.$client as Pool).end();
  }
}

describe('query logger', () => {
  it('must not print the values a query bound via DEBUG outside development', async () => {
    for (const mode of ['test', 'tunnel', 'staging', 'production'] as const) {
      expect(await printsBoundValue(mode, true), mode).toBe(false);
    }
  });

  it('prints queries with DEBUG in development (positive control)', async () => {
    expect(await printsBoundValue('development', true)).toBe(true);
    expect(await printsBoundValue('development', false)).toBe(false);
  });
});

describe('pool health', () => {
  it('must not end the process when the database ends an idle connection', async () => {
    const db = createPgConnection(testDatabaseUrl, { max: 1 });
    const pool = db.$client as Pool;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const uncaught = vi.fn();
    process.on('uncaughtException', uncaught);
    try {
      const { rows } = await pool.query('select pg_backend_pid() as pid');
      const killer = createPgConnection(testDatabaseUrl, { max: 1 });
      await killer.execute(sql`select pg_terminate_backend(${rows[0].pid})`);
      await (killer.$client as Pool).end();
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(uncaught).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
      expect((await pool.query('select 1 as ok')).rows[0].ok).toBe(1);
    } finally {
      process.off('uncaughtException', uncaught);
      warn.mockRestore();
      await pool.end();
    }
  });
});

// The table owner bypasses RLS: a request never reaches it, while the jobs the API process works under `singleVM` do.
describe('getAdminDb', () => {
  it('throws inside a request, the seed connection too', async () => {
    const app = new Hono<Env>();
    app.use((ctx, next) => runWithLogContext(ctx, next));
    app.get('/', (ctx) => {
      expect(() => getAdminDb('request probe')).toThrow(/refused/);
      expect(() => getSeedDb()).toThrow(/refused/);
      return ctx.body(null, 204);
    });
    expect((await app.request('/')).status).toBe(204);
  });

  it('serves the retention job as the jobs worker runs it', async () => {
    // pg-boss calls a worked handler from a loop the worker starts at boot, outside any request.
    const work = vi.fn<(name: string, handler: () => Promise<void>) => Promise<void>>(async () => {});
    await workDeclared({ work } as never);
    const retention = work.mock.calls.find(([name]) => name === 'retention')?.[1];
    await expect(retention?.()).resolves.toBeUndefined();
  });
});
