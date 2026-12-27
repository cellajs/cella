// review:unreviewed

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg, { type Pool } from 'pg';
import { failedQueryReason } from 'shared/telemetry/failed-query';
import { describe, expect, it } from 'vitest';
import { createPgConnection } from '#/db/create-pg-connection';
import { describeOpenTransactions } from '#/db/migrate-timeouts';

describe('migrate session timeouts', () => {
  it('fails a DDL statement blocked by an open transaction once lock_timeout runs out, and lists that transaction', async () => {
    const url = process.env.DATABASE_ADMIN_URL;
    if (!url) throw new Error('DATABASE_ADMIN_URL is not set for the test run');
    const table = `lock_probe_${randomUUID().replaceAll('-', '')}`;
    const timeouts = { lockMs: 300, statementMs: 5_000 };
    const holder = new pg.Client({ connectionString: url, application_name: 'lock-holder' });
    const migrator = createPgConnection(url, { max: 1, sessionTimeouts: timeouts });
    await holder.connect();
    try {
      await holder.query(`CREATE TABLE ${table} (id int)`);
      // Holds a lock like the open transaction that a session of a destroyed VM leaves behind.
      await holder.query('BEGIN');
      await holder.query(`SELECT * FROM ${table}`);

      const startedAt = Date.now();
      const error = await migrator.execute(sql.raw(`ALTER TABLE ${table} ADD COLUMN extra int`)).catch((err: unknown) => err);
      expect(Date.now() - startedAt).toBeLessThan(4_000);
      expect(error instanceof Error && failedQueryReason(error.cause)).toMatch(/lock timeout/);

      const sessions = await describeOpenTransactions(migrator);
      expect(sessions.some((line) => line.includes('app=lock-holder') && line.includes('state=idle in transaction'))).toBe(true);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await holder.query(`DROP TABLE IF EXISTS ${table}`);
      await holder.end();
      await (migrator.$client as Pool).end();
    }
  });
});
