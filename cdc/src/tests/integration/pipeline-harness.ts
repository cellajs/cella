// review:unreviewed

import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { PgoutputPlugin } from 'pg-logical-replication';
import { appConfig, hierarchy } from 'shared';
import { buildTestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { cdcPublicationName } from '../../constants';
import { env } from '../../env';
import { cdcDb } from '../../lib/db';
import { replicationState } from '../../lib/replication-state';
import { wsClient } from '../../network/websocket-client';
import { subscribeWithReconnect } from '../../pipeline/replication';
import { stopCdc } from '../../pipeline/start';

/** Poll `holds` until it answers true or the deadline passes. */
export async function waitFor(holds: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await holds()) return;
    await sleep(50);
  }
  throw new Error(`Timeout waiting for: ${label}`);
}

/** Whether the CDC replication slot is currently held by a connection. */
export async function slotActive(): Promise<boolean> {
  const res = await cdcDb.execute<{ active: boolean }>(sql`SELECT active FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}`);
  return res.rows[0]?.active ?? false;
}

/** Where the attachments of one organization live in a test. */
export interface AttachmentHome {
  /** Ancestor columns below the organization: a seeded channel's id, or null for an optional ancestor. */
  columns: Record<string, string | null>;
  /** Removes the seeded channels with their activities and counters, once the attachments in them are gone. */
  remove: () => Promise<void>;
}

/**
 * Seeds the channels an attachment's foreign key needs, from an organization down to its parent: none in the template.
 * Call it before the counters are recalculated and the pipeline starts: both then start from these channels.
 */
export async function seedAttachmentHome(organization: { id: string; tenantId: string }): Promise<AttachmentHome> {
  const plan = buildTestEntityHierarchyPlan({ entityType: 'attachment', organizationId: organization.id, makeChannelId: () => generateId() });
  const channelIds = sql.join(
    plan.seedChannelRows.map((row) => sql`${row.id}`),
    sql`, `,
  );

  for (const row of plan.seedChannelRows) {
    const ancestorNames = sql.join(
      row.ancestorColumns.map((column) => sql.identifier(column.columnName)),
      sql`, `,
    );
    const ancestorValues = sql.join(
      row.ancestorColumns.map((column) => sql`${column.id}`),
      sql`, `,
    );
    await cdcDb.execute(sql`
      INSERT INTO ${sql.identifier(row.tableName)} (id, tenant_id, entity_type, name, slug, ${ancestorNames})
      VALUES (${row.id}, ${organization.tenantId}, ${row.channelType}, ${`home ${row.channelType}`}, ${`home-${row.id}`}, ${ancestorValues})
    `);
  }

  const nullable = new Set<string>(hierarchy.getNullableAncestors('attachment'));
  const columns = Object.fromEntries(
    plan.sqlChannelColumns
      .filter(({ channelType }) => channelType !== 'organization')
      .map(({ channelType, id }) => [appConfig.entityIdColumnKeys[channelType], nullable.has(channelType) ? null : id]),
  );

  const remove = async () => {
    if (plan.seedChannelRows.length === 0) return;
    await cdcDb.execute(sql`DELETE FROM activities WHERE subject_id IN (${channelIds})`);
    await cdcDb.execute(sql`DELETE FROM channel_counters WHERE channel_key IN (${channelIds})`);
    // Children before parents.
    for (const row of [...plan.seedChannelRows].reverse())
      await cdcDb.execute(sql`DELETE FROM ${sql.identifier(row.tableName)} WHERE id = ${row.id}`);
  };

  return { columns, remove };
}

export interface CdcPipelineHarness {
  /** Ends the subscription loop like CDC's shutdown does, and leaves the slot where it is. */
  stopReading: () => Promise<void>;
  /** Starts the loop again on the same slot, like CDC at startup, and waits until the loop reads. */
  readAgain: () => Promise<void>;
  /** Stops CDC for good: the loop, the socket to the API, and the slot. */
  stop: () => Promise<void>;
}

/**
 * Starts CDC's real subscription loop in this process, on a new slot, and waits until the loop reads.
 * Arrange the database and start a downstream WebSocket server first: the loop settles lost cases like in production.
 */
export async function startCdcPipeline(): Promise<CdcPipelineHarness> {
  const existing = await cdcDb.execute<{ active: boolean }>(sql`SELECT active FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}`);
  if (existing.rows[0]?.active) {
    throw new Error(`Replication slot '${env.CDC_SLOT_NAME}' is already active: another CDC process is using the test DB`);
  }
  if (existing.rows.length) {
    await cdcDb.execute(sql`SELECT pg_drop_replication_slot(${env.CDC_SLOT_NAME})`);
  }

  // The loop must find the slot: a slot the loop makes on a database with a history is a lost case.
  await cdcDb.execute(sql`SELECT pg_create_logical_replication_slot(${env.CDC_SLOT_NAME}, 'pgoutput')`);

  const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: [cdcPublicationName], messages: true });
  let looping = false;

  const readAgain = async () => {
    replicationState.stopping = false;
    looping = true;
    void subscribeWithReconnect(plugin).finally(() => {
      looping = false;
    });
    await waitFor(() => replicationState.subscribed && slotActive(), 15_000, 'replication slot active');
  };

  const loopEnded = async () => {
    // The loop ends with its subscription or after its current wait, which is at most the longest wait before a read.
    await waitFor(() => !looping, 35_000, 'the subscription loop ended');
    await waitFor(async () => !(await slotActive()), 10_000, `replication slot '${env.CDC_SLOT_NAME}' released`);
  };

  const stopReading = async () => {
    replicationState.stopping = true;
    await replicationState.client?.stop().catch(() => {});
    await loopEnded();
  };

  wsClient.connect();
  await waitFor(() => wsClient.isConnected(), 15_000, 'CDC websocket connected');
  await readAgain();

  return {
    stopReading,
    readAgain,
    async stop() {
      // CDC's own shutdown records what is pending while the API can take it, then ends the socket and the loop.
      await stopCdc().catch(() => {});
      await loopEnded().catch(() => {});
      await cdcDb
        .execute(
          sql`SELECT pg_drop_replication_slot(${env.CDC_SLOT_NAME})
              WHERE EXISTS (SELECT 1 FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME})`,
        )
        .catch(() => {});
    },
  };
}
