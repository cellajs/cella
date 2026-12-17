// review:unreviewed

import { sql, TransactionRollbackError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { boundHostTrigger, boundHostTriggerSql } from '../scripts/migrations/10-bound-hosts.migration';
import { maintenanceDb } from './helpers';

const host = '0193e8b2-0000-7000-8000-000000000001';
const otherHost = '0193e8b2-0000-7000-8000-000000000002';
const draft = '0193e8b2-0000-7000-8000-000000000003';

const boundDraft = '0193e8b2-0000-7000-8000-000000000004';

interface HostRow {
  id: string;
  bound_counter: number;
  stx: Record<string, unknown>;
}
type Tx = Parameters<Parameters<typeof maintenanceDb.transaction>[0]>[0];

/** The template declares no product binding: the touch runs on two test tables that the rollback drops. */
describe('the touch of a bound host', () => {
  it('moves each existing host once per statement, keeps purges and drafts silent and refuses a row that changes its host', async () => {
    const counters: number[][] = [];
    let touchedStx: Record<string, unknown> = {};
    const readHosts = async (tx: Tx) => {
      const { rows } = await tx.execute<HostRow>(sql`SELECT id, bound_counter, stx FROM bound_test_hosts ORDER BY id`);
      counters.push(rows.map(({ bound_counter }) => bound_counter));
      return rows;
    };

    await expect(
      maintenanceDb.transaction(async (tx) => {
        await tx.execute(
          sql`CREATE TABLE public.bound_test_hosts (id uuid PRIMARY KEY, bound_counter integer NOT NULL DEFAULT 0, stx jsonb NOT NULL, deleted_at timestamptz)`,
        );
        await tx.execute(
          sql`CREATE TABLE public.bound_test_rows (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), host_id uuid, published_at timestamptz DEFAULT now(), deleted_at timestamptz)`,
        );
        const touch = boundHostTrigger({
          tableName: 'bound_test_rows',
          hostTableName: 'bound_test_hosts',
          boundHostColumn: 'host_id',
          boundCounterColumn: 'bound_counter',
          publishedColumn: 'published_at',
        });
        await tx.execute(sql.raw(boundHostTriggerSql(touch)));
        const stx = JSON.stringify({ mutationId: 'm-1', sourceId: 'tab-1', fieldTimestamps: { name: '0001' } });
        await tx.execute(sql`INSERT INTO bound_test_hosts (id, stx) VALUES (${host}, ${stx}::jsonb), (${otherHost}, ${stx}::jsonb)`);

        await tx.execute(sql`INSERT INTO bound_test_rows (host_id) VALUES (${host}), (${host}), (NULL)`);
        touchedStx = (await readHosts(tx))[0].stx;

        // A tombstone tells the host's readers; the purge of tombstones and the delete of an unbound row tell no one.
        await tx.execute(sql`UPDATE bound_test_rows SET deleted_at = now() WHERE host_id IS NOT NULL`);
        await tx.execute(sql`DELETE FROM bound_test_rows WHERE deleted_at IS NOT NULL`);
        await tx.execute(sql`DELETE FROM bound_test_rows`);
        await readHosts(tx);

        // A draft takes its host when it publishes; a later change of host is refused.
        await tx.execute(sql`INSERT INTO bound_test_rows (id, host_id, published_at) VALUES (${draft}, NULL, NULL)`);
        await tx.execute(sql`UPDATE bound_test_rows SET host_id = ${otherHost}, published_at = now() WHERE id = ${draft}`);
        await expect(
          tx.transaction((savepoint) => savepoint.execute(sql`UPDATE bound_test_rows SET host_id = ${host} WHERE id = ${draft}`)),
        ).rejects.toMatchObject({ cause: { message: expect.stringContaining('changed its host') } });
        await readHosts(tx);

        // The autosaves of a draft that names its host tell no one; its publish does, and so does an unpublish.
        await tx.execute(sql`INSERT INTO bound_test_rows (id, host_id, published_at) VALUES (${boundDraft}, ${host}, NULL)`);
        await tx.execute(sql`UPDATE bound_test_rows SET published_at = NULL WHERE id = ${boundDraft}`);
        await readHosts(tx);
        await tx.execute(sql`UPDATE bound_test_rows SET published_at = now() WHERE id = ${boundDraft}`);
        await tx.execute(sql`UPDATE bound_test_rows SET published_at = NULL WHERE id = ${boundDraft}`);
        await tx.execute(sql`DELETE FROM bound_test_rows WHERE id = ${boundDraft}`);
        await readHosts(tx);

        // A deleted host stays untouched: the delete of its bound rows runs after the host's own.
        await tx.execute(sql`UPDATE bound_test_hosts SET deleted_at = now() WHERE id = ${otherHost}`);
        await tx.execute(sql`UPDATE bound_test_rows SET deleted_at = now() WHERE id = ${draft}`);
        await readHosts(tx);
        tx.rollback();
      }),
    ).rejects.toThrow(TransactionRollbackError);

    expect(counters).toEqual([
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 1],
      [4, 1],
      [4, 1],
    ]);
    expect(touchedStx).toMatchObject({ sourceId: 'server', fieldTimestamps: { name: '0001' } });
    expect(touchedStx.mutationId).not.toBe('m-1');
  });
});
