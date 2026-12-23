// review:unreviewed

import { sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { describe, expect, it } from 'vitest';
import type { ActorContext } from '#/core/context';
import { baseDb, type DbOrTx } from '#/db/db';
import { tenantRead, tenantReadById, tenantWrite, tenantWriteById } from '#/db/tenant-transaction';
import { writeTransaction } from '#/db/write-transaction';

// requestTransaction reads only `var.db` and `var.organizationId`; the rest of a request context is absent (test mock).
const ctxWith = (db: DbOrTx, organizationId: string) => ({ var: { db, organizationId } }) as unknown as ActorContext;

/** The connection's server process: equal pids mean one connection and one transaction. */
const backendPid = async (db: DbOrTx) => {
  const { rows } = await db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
  return rows[0].pid;
};

/**
 * A tenant helper inside a tenant transaction runs on the transaction's connection and sees its uncommitted rows.
 * An app's `organization.created` handler, which fills a demo inside its build, depends on this.
 * An operation on a second connection would survive the outer transaction's rollback.
 */
describe('joining an open tenant transaction', () => {
  it('runs a same-tenant read or write on the open connection', async () => {
    const organizationId = generateId();
    await tenantWriteById(organizationId, async (outerTx) => {
      const outerPid = await backendPid(outerTx);
      const ctx = ctxWith(outerTx, organizationId);
      await tenantWrite(ctx, async (txCtx) => {
        expect(await backendPid(txCtx.var.db)).toBe(outerPid);
      });
      await tenantRead(ctx, async (readCtx) => {
        expect(await backendPid(readCtx.var.db)).toBe(outerPid);
      });
    });
  });

  it('rejects a request for another tenant, and a write inside a read-only transaction', async () => {
    const organizationId = generateId();
    await tenantWriteById(organizationId, async (outerTx) => {
      const foreign = ctxWith(outerTx, generateId());
      await expect(tenantWrite(foreign, async () => {})).rejects.toThrow('another tenant');
    });
    await tenantReadById(organizationId, async (outerTx) => {
      const ctx = ctxWith(outerTx, organizationId);
      await expect(tenantWrite(ctx, async () => {})).rejects.toThrow('read only');
      // The rejections left the outer transaction usable.
      expect(await backendPid(outerTx)).toBeGreaterThan(0);
    });
  });

  it('rejects a request inside a transaction no tenant helper opened', async () => {
    const organizationId = generateId();
    await writeTransaction({ var: { db: baseDb } }, async ({ var: { db } }) => {
      await expect(tenantRead(ctxWith(db, organizationId), async () => {})).rejects.toThrow('no tenant helper opened');
      await expect(tenantWrite(ctxWith(db, organizationId), async () => {})).rejects.toThrow('no tenant helper opened');
    });
  });

  it('rejects to open a transaction for an organization id that is not a UUID', async () => {
    await expect(tenantReadById('not-a-uuid', async () => {})).rejects.toThrow('not a UUID');
    await expect(tenantWriteById('not-a-uuid', async () => {})).rejects.toThrow('not a UUID');
  });
});
