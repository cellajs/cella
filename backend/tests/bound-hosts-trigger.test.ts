import { sql, TransactionRollbackError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { baseDb } from '#/db/db';
import { boundHostTrigger, boundHostTriggerSql } from '../scripts/migrations/10-bound-hosts.migration';

const host = '0193e8b2-0000-7000-8000-000000000001';
const otherHost = '0193e8b2-0000-7000-8000-000000000002';

/** The template declares no binding: the touch runs on two tables made for the test, which the rollback drops again. */
describe('the touch of a bound host', () => {
  it('moves the version of each host a statement writes bound rows of, once, with a server stx that keeps its field timestamps', async () => {
    const seen: Array<{ id: string; bound_version: number; stx: Record<string, unknown> }>[] = [];
    const hosts = async (tx: Parameters<Parameters<typeof baseDb.transaction>[0]>[0]) => {
      const { rows } = await tx.execute<{ id: string; bound_version: number; stx: Record<string, unknown> }>(
        sql`SELECT id, bound_version, stx FROM bound_test_hosts ORDER BY id`,
      );
      seen.push(rows);
    };

    await expect(
      baseDb.transaction(async (tx) => {
        await tx.execute(
          sql`CREATE TABLE public.bound_test_hosts (id uuid PRIMARY KEY, bound_version integer NOT NULL DEFAULT 0, stx jsonb NOT NULL)`,
        );
        await tx.execute(sql`CREATE TABLE public.bound_test_rows (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), host_id uuid)`);
        const touch = boundHostTrigger({
          tableName: 'bound_test_rows',
          hostTableName: 'bound_test_hosts',
          bindingColumn: 'host_id',
          boundVersionColumn: 'bound_version',
        });
        await tx.execute(sql.raw(boundHostTriggerSql(touch)));
        const stx = { mutationId: 'm-1', sourceId: 'tab-1', fieldTimestamps: { name: '0001' } };
        await tx.execute(
          sql`INSERT INTO bound_test_hosts (id, stx) VALUES (${host}, ${JSON.stringify(stx)}::jsonb), (${otherHost}, ${JSON.stringify(stx)}::jsonb)`,
        );

        await tx.execute(sql`INSERT INTO bound_test_rows (host_id) VALUES (${host}), (${host}), (NULL)`);
        await hosts(tx);
        await tx.execute(sql`UPDATE bound_test_rows SET host_id = host_id WHERE host_id IS NOT NULL`);
        await tx.execute(sql`DELETE FROM bound_test_rows WHERE host_id IS NULL`);
        await tx.execute(sql`DELETE FROM bound_test_rows`);
        await hosts(tx);
        tx.rollback();
      }),
    ).rejects.toThrow(TransactionRollbackError);

    const [afterInsert, afterDeletes] = seen;
    expect(afterInsert.map(({ bound_version }) => bound_version)).toEqual([1, 0]);
    expect(afterInsert[0].stx).toMatchObject({ sourceId: 'server', fieldTimestamps: { name: '0001' } });
    expect(afterInsert[0].stx.mutationId).not.toBe('m-1');
    // The update and the last delete each touch it, the delete of the unbound row does not.
    expect(afterDeletes.map(({ bound_version }) => bound_version)).toEqual([3, 0]);
  });
});
