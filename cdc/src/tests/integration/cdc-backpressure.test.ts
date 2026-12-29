// review:unreviewed

import { eq, gt, inArray, sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { activitiesTable } from '#/modules/activities/activities-db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockAttachment } from '#/modules/attachment/attachment-mocks';
import { recountChannelCounters } from '#/modules/entities/counters-queries';
import { syncBulkWritesTable, syncIncidentsTable } from '#/modules/entities/sync-state-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { cdcPublicationName } from '../../constants';
import { env } from '../../env';
import { cdcDb } from '../../lib/db';
import { replicationState } from '../../lib/replication-state';
import { walLevelProblem } from '../../lib/setup-check';
import { wsClient } from '../../network/websocket-client';
import { type AttachmentHome, type CdcPipelineHarness, seedAttachmentHome, slotActive, startCdcPipeline, waitFor } from './pipeline-harness';

const wsPort = Number(new URL(process.env.BACKEND_INTERNAL_URL ?? 'http://127.0.0.1:4788').port || 4788);

/** The TEST_SUITE gate is in vitest.config.ts. */
async function probeReady(): Promise<boolean> {
  try {
    if (await walLevelProblem()) return false;
    const pub = await cdcDb.execute<{ ok: number }>(sql`SELECT 1 AS ok FROM pg_publication WHERE pubname = ${cdcPublicationName}`);
    return pub.rows.length > 0;
  } catch {
    return false;
  }
}

const ready = await probeReady();

async function slotLagBytes(): Promise<number> {
  const res = await cdcDb.execute<{ lag: string | null }>(
    sql`SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)::text AS lag
        FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}`,
  );
  return Number(res.rows[0]?.lag ?? 0);
}

async function slotReached(target: string): Promise<boolean> {
  const slot = await cdcDb.execute<{ reached: boolean }>(sql`
    SELECT confirmed_flush_lsn >= ${target}::pg_lsn AS reached FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}
  `);
  return slot.rows[0]?.reached === true;
}

const recordedOf = async (ids: string[]) =>
  (await cdcDb.select({ id: activitiesTable.id }).from(activitiesTable).where(inArray(activitiesTable.subjectId, ids))).length;

interface ReceivedMessage {
  activityIds: string[];
  rowIds: string[];
}

/** Runs CDC's real subscription loop against a stub API. */
describe.skipIf(!ready)('CDC backpressure (integration)', () => {
  let WebSocketServer: typeof import('ws').WebSocketServer;
  let wss: import('ws').WebSocketServer | null = null;
  /** Row messages the stub API received, without health reports. */
  let received: ReceivedMessage[] = [];
  let harness: CdcPipelineHarness | null = null;
  const startedAt = new Date().toISOString();
  const organizationId = generateId();
  /** The organization's tenant has the organization's id. */
  const tenantRowIds: string[] = [organizationId];
  const attachmentIds: string[] = [];
  let home: AttachmentHome;
  /** Tenants written while the stub was down. */
  const burstIds: string[] = [];

  const delivered = (id: string) => received.some((message) => message.rowIds.includes(id));

  async function startStubWs(): Promise<void> {
    await new Promise<void>((resolve) => {
      wss = new WebSocketServer({ port: wsPort });
      wss.on('connection', (socket) => {
        socket.on('message', (data) => {
          try {
            const { activity, rows } = JSON.parse(data.toString()) as {
              activity?: { id: string; subjectId: string };
              rows?: { activityId: string; rowData: { id: string } }[];
            };
            // Only a row message carries `activity`; a product message lists its `rows`, any other holds one row.
            if (!activity) return;
            if (rows) received.push({ activityIds: rows.map((row: any) => row.activityId), rowIds: rows.map((row: any) => row.rowData.id) });
            else received.push({ activityIds: [activity.id], rowIds: [activity.subjectId] });
          } catch {
            // ignore non-JSON / control frames
          }
        });
      });
      wss.on('listening', () => resolve());
    });
  }

  async function stopStubWs(): Promise<void> {
    const server = wss;
    if (!server) return;
    for (const client of server.clients) client.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    wss = null;
  }

  /** Inserts a captured `tenant` row, which gives one activity and one message. */
  async function insertTenant(): Promise<string> {
    const id = generateId();
    tenantRowIds.push(id);
    await cdcDb.execute(sql`INSERT INTO tenants (id) VALUES (${id})`);
    return id;
  }

  /** A new attachment in the suite's organization: a product row, which gets a sequence value. */
  const attachmentRow = () => {
    const id = generateId();
    attachmentIds.push(id);
    return {
      ...mockAttachment(`backpressure:${id}`),
      id,
      organizationId,
      ...home.columns,
      createdBy: null,
      updatedBy: null,
      deletedBy: null,
      seq: 0,
    };
  };

  const counts = async () =>
    ((await cdcDb.execute<{ counts: Record<string, number> }>(sql`SELECT counts FROM channel_counters WHERE channel_id = ${organizationId}`)).rows[0]
      ?.counts ?? {}) as Record<string, number>;

  beforeAll(async () => {
    ({ WebSocketServer } = await import('ws'));

    await startStubWs();

    // The loop rebuilds empty counters on a database with a history: the sync counters start from what the tables hold.
    await cdcDb.execute(sql`INSERT INTO tenants (id) VALUES (${organizationId})`);
    await cdcDb.insert(organizationsTable).values({ ...mockOrganization({ id: organizationId }), slug: `bp-${organizationId}` });
    home = await seedAttachmentHome(organizationId);
    await recountChannelCounters({ var: { db: cdcDb } }, null);

    harness = await startCdcPipeline();
  }, 30_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await harness?.stop();
    await stopStubWs();
    const subjects = [...tenantRowIds, ...attachmentIds];
    await cdcDb.delete(activitiesTable).where(inArray(activitiesTable.subjectId, subjects));
    if (attachmentIds.length) await cdcDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, attachmentIds));
    await home.remove();
    await cdcDb.execute(sql`DELETE FROM channel_counters WHERE channel_id = ${organizationId}`);
    await cdcDb.delete(organizationsTable).where(eq(organizationsTable.id, organizationId));
    await cdcDb.execute(
      sql`DELETE FROM tenants WHERE id IN (${sql.join(
        tenantRowIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    await cdcDb.execute(sql`DELETE FROM sync_incidents WHERE created_at >= ${startedAt}`);
  }, 60_000);

  it('delivers a captured change downstream and advances the slot', async () => {
    const before = received.length;
    const id = await insertTenant();

    await waitFor(() => delivered(id), 15_000, 'activity delivered to WS');
    expect(received.length).toBeGreaterThan(before);

    await waitFor(async () => (await slotLagBytes()) < 65_536, 15_000, 'slot drained while WS up');
  }, 30_000);

  it('advances an idle slot past WAL that carries no published change', async () => {
    // A flush acknowledges up to its last commit; only the idle acknowledgement moves the slot past later WAL.
    const res = await cdcDb.execute<{ target: string }>(sql`
      SELECT pg_logical_emit_message(false, 'cdc-idle-test', repeat('x', 1048576))::text AS target
    `);

    await waitFor(() => slotReached(res.rows[0].target), 15_000, 'idle slot advanced past unpublished WAL');
  }, 30_000);

  it('moves the slot past a source transaction whose rows CDC drops entirely, with nothing else written', async () => {
    const id = await insertTenant();
    await waitFor(() => delivered(id), 15_000, 'the tenant recorded');
    const messages = received.length;

    // Postgres writes a no-op update to the WAL and the parser drops it: no flush acknowledges its transaction.
    await cdcDb.execute(sql`UPDATE tenants SET status = status WHERE id = ${id}`);
    const { target } = (await cdcDb.execute<{ target: string }>(sql`SELECT pg_current_wal_flush_lsn()::text AS target`)).rows[0];

    // The idle acknowledgement of the keepalive position moves the slot within seconds, with no other change.
    await waitFor(() => slotReached(target), 15_000, 'the slot moved past the commit of the dropped transaction');
    expect(await recordedOf([id])).toBe(1);
    expect(received.length).toBe(messages);
  }, 30_000);

  it('records none of a declared bulk transaction: one incident, a new generation, and the slot past its commit', async () => {
    const generation = replicationState.generation ?? 0;
    const rows = [attachmentRow(), attachmentRow(), attachmentRow()];

    // Like the migrate companion, as the tables' owner: the bulk write row first, then the rows, in one transaction.
    const { target } = await cdcDb.transaction(async (tx) => {
      await tx.insert(syncBulkWritesTable).values({ label: 'migrate:backpressure-test' });
      await tx.insert(attachmentsTable).values(rows);
      return (await tx.execute<{ target: string }>(sql`SELECT pg_current_wal_insert_lsn()::text AS target`)).rows[0];
    });

    await waitFor(() => slotReached(target), 15_000, 'the slot moved past the bulk transaction');
    expect(await recordedOf(rows.map((row) => row.id))).toBe(0);
    const incidents = await cdcDb
      .select({
        reason: syncIncidentsTable.reason,
        error: syncIncidentsTable.error,
        discardedChanges: syncIncidentsTable.discardedChanges,
        organizationIds: syncIncidentsTable.organizationIds,
      })
      .from(syncIncidentsTable)
      .where(gt(syncIncidentsTable.createdAt, startedAt));
    expect(incidents).toEqual([
      { reason: 'bulk_write', error: 'migrate:backpressure-test', discardedChanges: { attachments: 3 }, organizationIds: [organizationId] },
    ]);
    expect(replicationState.generation).toBeGreaterThan(generation);
    expect((await counts()).generation).toBe(replicationState.generation);
    expect(replicationState.failure).toBeNull();
  }, 30_000);

  it('rebuilds nothing for a backfill batch: no update is recorded, no incident, the same generation, and the slot past its commit', async () => {
    const rows = [attachmentRow(), attachmentRow()];
    const ids = rows.map((row) => row.id);
    await cdcDb.insert(attachmentsTable).values(rows);
    await waitFor(async () => (await recordedOf(ids)) === rows.length, 15_000, 'the new rows were recorded');
    const { generation } = replicationState;
    const incidents = await cdcDb.$count(syncIncidentsTable);

    // As `runBackfill` writes a batch, as the tables' owner: the bulk write row with the batch's last id, then only updates.
    const { target } = await cdcDb.transaction(async (tx) => {
      await tx.insert(syncBulkWritesTable).values({ label: 'backpressure-backfill', lastId: ids[1] });
      await tx.update(attachmentsTable).set({ filename: 'stored-another-way.png' }).where(inArray(attachmentsTable.id, ids));
      return (await tx.execute<{ target: string }>(sql`SELECT pg_current_wal_insert_lsn()::text AS target`)).rows[0];
    });

    await waitFor(() => slotReached(target), 15_000, 'the slot moved past the backfill batch');
    expect(await recordedOf(ids)).toBe(rows.length);
    expect(await cdcDb.$count(syncIncidentsTable)).toBe(incidents);
    expect(replicationState.generation).toBe(generation);
    expect(replicationState.failure).toBeNull();
  }, 30_000);

  it('records nothing while the API is away: the changes stay in the WAL', async () => {
    await stopStubWs();
    await waitFor(() => !wsClient.isConnected(), 10_000, 'CDC WS disconnected');
    await waitFor(async () => !replicationState.subscribed && !(await slotActive()), 10_000, 'the subscription ended');

    const lagBefore = await slotLagBytes();

    for (let i = 0; i < 200; i++) burstIds.push(await insertTenant());

    // Long enough for a CDC process that still read to have recorded the burst.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await recordedOf(burstIds)).toBe(0);
    expect(replicationState.failure).toBeNull();

    expect(await slotLagBytes()).toBeGreaterThan(lagBefore);
    // CDC waits for the API and does not try to read without it.
    expect(await slotActive()).toBe(false);
  }, 30_000);

  it('delivers every change written meanwhile once the API is back, and acknowledges them', async () => {
    received = [];

    await startStubWs();
    // No nudge: CDC's own reconnect brings the socket back.
    await waitFor(() => wsClient.isConnected(), 20_000, 'CDC WS reconnected');
    await waitFor(() => replicationState.subscribed, 20_000, 'replication resumed');

    await waitFor(() => burstIds.every(delivered), 30_000, 'the whole burst delivered after reconnect');
    expect(await recordedOf(burstIds)).toBe(burstIds.length);

    await waitFor(async () => (await slotLagBytes()) < 65_536, 30_000, 'backlog acknowledged after reconnect');

    const id = await insertTenant();
    await waitFor(() => delivered(id), 30_000, 'delivery goes on after reconnect');
  }, 120_000);

  it('reads again by itself after a flush that failed, and records every change once', async () => {
    received = [];
    const before = await counts();
    const subscription = replicationState.client;
    const tenant = { id: generateId() };
    tenantRowIds.push(tenant.id);
    const attachments = [attachmentRow(), attachmentRow(), attachmentRow()];

    // The second send of the next flush throws, like a socket cut between the two messages.
    let sends = 0;
    const realSend = wsClient.send.bind(wsClient);
    const send = vi.spyOn(wsClient, 'send').mockImplementation((data) => {
      sends += 1;
      if (sends === 2) throw new Error('The API is not reachable');
      realSend(data);
    });

    // One source transaction makes one flush: the tenant goes to the API alone and first, the attachments after it.
    await cdcDb.transaction(async (tx) => {
      await tx.execute(sql`INSERT INTO tenants (id) VALUES (${tenant.id})`);
      await tx.insert(attachmentsTable).values(attachments);
    });

    const ids = attachments.map((attachment) => attachment.id);
    await waitFor(() => ids.every(delivered), 20_000, 'the attachments delivered by the second read');
    await waitFor(() => replicationState.failure === null, 10_000, 'the failure is behind CDC');
    send.mockRestore();

    // The flush failed after it was recorded, and the loop made a new subscription without any help.
    expect(sends).toBeGreaterThanOrEqual(4);
    expect(replicationState.client).not.toBe(subscription);

    // Recorded once, however often delivered: one activity for each row.
    for (const id of [tenant.id, ...ids]) expect(await recordedOf([id])).toBe(1);
    // One sequence value for each product row, and the counters moved by exactly these rows.
    const seqs = (await cdcDb.select({ seq: attachmentsTable.seq }).from(attachmentsTable).where(inArray(attachmentsTable.id, ids))).map((row) =>
      Number(row.seq),
    );
    const after = await counts();
    expect(after.sequence).toBe((before.sequence ?? 0) + 3);
    expect([...seqs].sort((a, b) => a - b)).toEqual([after.sequence - 2, after.sequence - 1, after.sequence]);
    expect(after['e:c:attachment']).toBe((before['e:c:attachment'] ?? 0) + 3);

    // Delivery is at least once: the tenant's message went out on both reads, with the same activity id.
    const tenantMessages = received.filter((message) => message.rowIds.includes(tenant.id));
    expect(tenantMessages).toHaveLength(2);
    expect(tenantMessages[0].activityIds).toEqual(tenantMessages[1].activityIds);
    expect(received.filter((message) => message.rowIds.includes(ids[0]))).toHaveLength(1);
  }, 60_000);
});
