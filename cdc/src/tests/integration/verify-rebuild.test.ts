// review:unreviewed

import { desc, eq, inArray, sql } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { activitiesTable } from '#/modules/activities/activities-db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockAttachment } from '#/modules/attachment/attachment-mocks';
import { recountChannelCounters } from '#/modules/entities/counters-queries';
import { awaitSyncCounterResult, clearSyncCounterRequest, findSyncCounterRequest, requestSyncCounters } from '#/modules/entities/sync-requests';
import { type SyncCorrection, syncIncidentsTable, syncStateTable } from '#/modules/entities/sync-state-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { cdcPublicationName, resourceLimits } from '../../constants';
import { env } from '../../env';
import { cdcMetrics } from '../../lib/cdc-metrics';
import { cdcDb } from '../../lib/db';
import { fence } from '../../lib/fence';
import { replicationState } from '../../lib/replication-state';
import { walLevelProblem } from '../../lib/setup-check';
import { gradeHealth } from '../../network/health';
import { createReplicationSlot, findReplicationSlot, runFullResets } from '../../pipeline/replication';
import {
  processSyncCounterRequests,
  rebuildSyncCounters,
  startCounterVerifySchedule,
  stopCounterVerifySchedule,
  verifySyncCounters,
} from '../../pipeline/sync-counters';
import { type AttachmentHome, type CdcPipelineHarness, seedAttachmentHome, startCdcPipeline, waitFor } from './pipeline-harness';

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

/** Verify and rebuild on the real pipeline, while rows are written, streamed and recorded. */
describe.skipIf(!ready)('Verify and rebuild (integration)', () => {
  const organizationId = generateId();
  /** A second organization, in its own tenant, for the test that needs an exact count. */
  const smallOrganizationId = generateId();
  const attachmentIds: string[] = [];
  /** By organization id. */
  const homes: Record<string, AttachmentHome> = {};
  let startedAt = '';
  let WebSocketServer: typeof import('ws').WebSocketServer;
  let wss: import('ws').WebSocketServer | null = null;
  let harness: CdcPipelineHarness | null = null;
  /** Whether CDC's loop runs, which the test before may have left either way. */
  let reading = false;

  const insertAttachments = async (count: number, inOrganization = organizationId): Promise<string[]> => {
    const ids = Array.from({ length: count }, () => generateId());
    attachmentIds.push(...ids);
    await cdcDb.insert(attachmentsTable).values(
      ids.map((id) => ({
        ...mockAttachment(`verify:${id}`),
        id,
        organizationId: inOrganization,
        ...homes[inOrganization].columns,
        createdBy: null,
        updatedBy: null,
        seq: 0,
      })),
    );
    return ids;
  };
  const insertAttachment = async (inOrganization = organizationId): Promise<string> => (await insertAttachments(1, inOrganization))[0];

  const counts = async (ofOrganization = organizationId) =>
    ((await cdcDb.execute<{ counts: Record<string, number> }>(sql`SELECT counts FROM channel_counters WHERE channel_id = ${ofOrganization}`)).rows[0]
      ?.counts ?? {}) as Record<string, number>;
  const existingAttachments = async (ofOrganization = organizationId) =>
    Number(
      (await cdcDb.execute<{ count: string }>(sql`SELECT count(*) FROM attachments WHERE organization_id = ${ofOrganization} AND deleted_at IS NULL`))
        .rows[0].count,
    );
  const highestSeq = async () =>
    Number(
      (await cdcDb.execute<{ seq: string }>(sql`SELECT coalesce(max(seq), 0) AS seq FROM attachments WHERE organization_id = ${organizationId}`))
        .rows[0].seq,
    );
  const recordedFor = async (ids: string[]) =>
    (await cdcDb.select({ id: activitiesTable.id }).from(activitiesTable).where(inArray(activitiesTable.subjectId, ids))).length;
  const syncState = async () => (await cdcDb.select().from(syncStateTable).where(eq(syncStateTable.id, 'sync')))[0];
  const generation = async () => (await syncState())?.generation ?? 1;
  const lastIncident = async () => (await cdcDb.select().from(syncIncidentsTable).orderBy(desc(syncIncidentsTable.createdAt)).limit(1))[0];
  // ISO UTC text like every timestamp column: the string comparisons below rely on it.
  const dbNow = async () =>
    (await cdcDb.execute<{ now: string }>(sql`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now`)).rows[0]
      .now;
  const incidentsSince = async (since: string) =>
    await cdcDb.select().from(syncIncidentsTable).where(sql`${syncIncidentsTable.createdAt} > ${since}`).orderBy(syncIncidentsTable.createdAt);
  const rebuildsSince = async (since: string) => (await incidentsSince(since)).map(({ reason }) => reason);
  const setCounts = (values: Record<string, number>, ofOrganization = organizationId) =>
    cdcDb.execute(sql`UPDATE channel_counters SET counts = counts || ${JSON.stringify(values)}::jsonb WHERE channel_id = ${ofOrganization}`);

  /** The number of the last rebuild that covered the organization, as the API and the clients read it. */
  const generationOf = async (ofOrganization: string) => (await counts(ofOrganization)).generation ?? 0;

  /** Runs `fn` while a loop inserts `perInsert` rows at a time, adding their ids to `written`. */
  const whileWriting = async <T>(written: string[], perInsert: number, fn: () => Promise<T>, inOrganization = organizationId): Promise<T> => {
    let writing = true;
    const writer = (async () => {
      while (writing) written.push(...(await insertAttachments(perInsert, inOrganization)));
    })();
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const result = await fn();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return result;
    } finally {
      writing = false;
      await writer;
    }
  };

  const recorded = (ids: string[]) => waitFor(async () => (await recordedFor(ids)) >= ids.length, 20_000, 'rows recorded');

  /** Waits until the stream has passed the last rebuild. */
  const fencePassed = async () => {
    await waitFor(() => fence.mode === null, 20_000, 'the stream passed the rebuild');
    await waitFor(async () => !(await syncState())?.fence, 20_000, 'the fence of the rebuild forgotten');
  };

  const stopReading = async () => {
    if (reading) await harness?.stopReading();
    reading = false;
  };

  const readAgain = async () => {
    if (!reading) await harness?.readAgain();
    reading = true;
  };

  const readingWithNoFence = async () => {
    await readAgain();
    await fencePassed();
  };

  /**
   * Runs `fn` while no recount can finish: every recount reads `invitations`, which no flush of these tests touches.
   * CDC's sessions give up a lock after ten seconds: keep `fn` short.
   */
  const whileRecountsWait = (fn: () => Promise<void>) =>
    cdcDb.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE invitations IN ACCESS EXCLUSIVE MODE`);
      await fn();
    });

  /** Runs `fn` while no incident can be written, like CDC dying before its rebuild commits. */
  const withoutIncidents = async (fn: () => Promise<void>) => {
    await cdcDb.execute(sql`ALTER TABLE sync_incidents RENAME TO sync_incidents_away`);
    try {
      await fn();
    } finally {
      await cdcDb.execute(sql`ALTER TABLE sync_incidents_away RENAME TO sync_incidents`);
    }
  };

  beforeAll(async () => {
    ({ WebSocketServer } = await import('ws'));
    await new Promise<void>((resolve) => {
      wss = new WebSocketServer({ port: wsPort });
      wss.on('listening', () => resolve());
    });

    startedAt = await dbNow();
    await cdcDb.execute(sql`INSERT INTO tenants (id) VALUES (${organizationId}), (${smallOrganizationId})`);
    await cdcDb.insert(organizationsTable).values([
      { ...mockOrganization({ id: organizationId }), slug: `verify-${organizationId}` },
      { ...mockOrganization({ id: smallOrganizationId }), slug: `verify-${smallOrganizationId}` },
    ]);
    homes[organizationId] = await seedAttachmentHome(organizationId);
    homes[smallOrganizationId] = await seedAttachmentHome(smallOrganizationId);
    // Other suites leave rows and counters of their own: the sync counters start from what the tables hold.
    await recountChannelCounters({ var: { db: cdcDb } }, null);
    await cdcDb.update(syncStateTable).set({ fence: null, requested: null }).where(eq(syncStateTable.id, 'sync'));

    harness = await startCdcPipeline();
    reading = true;
  }, 60_000);

  afterAll(async () => {
    vi.useRealTimers();
    await harness?.stop();
    const server = wss;
    if (server) {
      for (const client of server.clients) client.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    fence.close();
    if (attachmentIds.length) {
      await cdcDb.delete(activitiesTable).where(inArray(activitiesTable.subjectId, attachmentIds));
      await cdcDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, attachmentIds));
    }
    for (const home of Object.values(homes)) await home.remove();
    await cdcDb.execute(sql`DELETE FROM activities WHERE subject_id IN (${organizationId}, ${smallOrganizationId})`);
    await cdcDb.execute(sql`DELETE FROM channel_counters WHERE channel_id IN (${organizationId}, ${smallOrganizationId})`);
    await cdcDb.delete(organizationsTable).where(inArray(organizationsTable.id, [organizationId, smallOrganizationId]));
    await cdcDb.execute(sql`DELETE FROM tenants WHERE id IN (${organizationId}, ${smallOrganizationId})`);
    await cdcDb.execute(sql`DELETE FROM sync_incidents WHERE created_at >= ${startedAt}`);
    await cdcDb.update(syncStateTable).set({ fence: null, requested: null }).where(eq(syncStateTable.id, 'sync'));
  }, 60_000);

  describe('verify', () => {
    it('finds the sync counters right while rows are written, and writes nothing', async () => {
      const first = await insertAttachments(3);
      await recorded(first);
      const before = await generation();

      // Rows keep arriving while the count runs: some commit before its snapshot and are recorded after it.
      const written: string[] = [];
      const differences = await whileWriting(written, 1, () => verifySyncCounters());
      await recorded(written);

      expect(written.length).toBeGreaterThan(0);
      expect(differences).toEqual([]);
      expect(await generation()).toBe(before);
      expect(await rebuildsSince(startedAt)).toEqual([]);
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
    }, 60_000);

    it('must not leave a wrong count or a low sequence counter standing: it rebuilds the sync counters and records what differed', async () => {
      await readingWithNoFence();
      const existing = await existingAttachments();
      const highest = await highestSeq();
      const before = await generation();
      const since = await dbNow();
      // A lost increment, and a sequence counter behind a value a row already holds.
      await setCounts({ 'e:c:attachment': existing + 3, sequence: 1 });

      const differences = await verifySyncCounters();

      expect(differences).toEqual(
        expect.arrayContaining([
          { channelId: organizationId, key: 'e:c:attachment', stored: existing + 3, counted: existing },
          { channelId: organizationId, key: 'sequence', stored: 1, counted: highest },
        ]),
      );
      const after = await counts();
      expect(after['e:c:attachment']).toBe(existing);
      expect(after.sequence).toBe(highest);
      // Clients are told: another generation, and one record of what was wrong.
      const rebuilt = await generation();
      expect(rebuilt).toBeGreaterThan(before);
      const incidents = await incidentsSince(since);
      expect(incidents).toHaveLength(1);
      expect(incidents[0]).toMatchObject({ reason: 'wrong_counters', corrections: differences, generation: rebuilt });

      // Positive control: right sync counters again.
      await fencePassed();
      expect(await verifySyncCounters()).toEqual([]);
      expect(await generation()).toBe(rebuilt);
    }, 60_000);

    it('must not send the clients of another organization back to the start: only the one with a wrong counter gets the new number', async () => {
      await readingWithNoFence();
      await rebuildSyncCounters('requested', null);
      await fencePassed();
      const before = await generation();
      expect([await generationOf(organizationId), await generationOf(smallOrganizationId)]).toEqual([before, before]);
      const since = await dbNow();
      await setCounts({ 'e:c:attachment': 9999 }, smallOrganizationId);

      await verifySyncCounters();

      const rebuilt = await generation();
      expect(rebuilt).toBeGreaterThan(before);
      expect([await generationOf(organizationId), await generationOf(smallOrganizationId)]).toEqual([before, rebuilt]);
      expect(await incidentsSince(since)).toMatchObject([{ reason: 'wrong_counters', organizationIds: [smallOrganizationId], generation: rebuilt }]);
      expect((await counts(smallOrganizationId))['e:c:attachment']).toBe(await existingAttachments(smallOrganizationId));
    }, 60_000);

    it('must not end above the tables when a delete is recorded inside the fence of a verify that found a count of zero', async () => {
      await readingWithNoFence();
      const pair = await insertAttachments(2, smallOrganizationId);
      const deleted = pair[1];
      await recorded(pair);
      await setCounts({ 'e:c:attachment': 0 }, smallOrganizationId);

      let verifying: Promise<SyncCorrection[] | null> = Promise.resolve(null);
      await whileRecountsWait(async () => {
        verifying = verifySyncCounters();
        await waitFor(() => fence.mode === 'verify', 5000, 'the verify took its snapshot');
        // Recorded inside the fence, the delete leaves the count at zero: adding the difference of two ends at two.
        await cdcDb.delete(attachmentsTable).where(eq(attachmentsTable.id, deleted));
        await waitFor(async () => (await recordedFor([deleted])) === 2, 5000, 'the delete recorded');
      });

      expect(await verifying).toEqual(expect.arrayContaining([{ channelId: smallOrganizationId, key: 'e:c:attachment', stored: 0, counted: 2 }]));
      expect(await existingAttachments(smallOrganizationId)).toBe(1);
      expect((await counts(smallOrganizationId))['e:c:attachment']).toBe(1);
      await fencePassed();
      expect(await verifySyncCounters()).toEqual([]);
    }, 60_000);

    it('must not hand out a generation again after a backup took the counter back', async () => {
      await readingWithNoFence();
      const existing = await existingAttachments();
      // A client holds a generation from minutes ago; the restored database holds the small number of its backup.
      const held = Math.floor(Date.now() / 60_000) - 5;
      await cdcDb.update(syncStateTable).set({ generation: 3 }).where(eq(syncStateTable.id, 'sync'));
      await setCounts({ 'e:c:attachment': existing + 1 });

      await verifySyncCounters();

      // A client may already hold 4, the backup's 3 plus one: the clock keeps the generation above what clients hold.
      expect(await generation()).toBeGreaterThan(held);
    }, 60_000);
  });

  describe('rebuild', () => {
    it.each([
      ['of every organization', null],
      ['of one of the two that write', [organizationId]],
    ])(
      'must not count a row twice nor miss one when the sync counters %s are rebuilt while CDC reads and rows are written',
      async (_which, rebuilt) => {
        await readingWithNoFence();
        const replicationClient = replicationState.client;
        // Rows arrive faster than a flush records them: a flush is in flight whenever the rebuild starts.
        const written: string[] = [];
        const writtenInSmall: string[] = [];

        await whileWriting(written, 20, () => whileWriting(writtenInSmall, 5, () => rebuildSyncCounters('requested', rebuilt), smallOrganizationId));

        await recorded([...written, ...writtenInSmall]);
        await fencePassed();

        expect(Math.min(written.length, writtenInSmall.length)).toBeGreaterThan(0);
        expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
        expect((await counts(smallOrganizationId))['e:c:attachment']).toBe(await existingAttachments(smallOrganizationId));
        expect((await counts()).sequence).toBe(await highestSeq());
        // The rebuild ran beside the same subscription, which still reads.
        expect(replicationState.client).toBe(replicationClient);
        expect(await verifySyncCounters()).toEqual([]);
      },
      120_000,
    );

    it('must not forget the rows a rebuild counted when another organization is rebuilt before the stream has passed them', async () => {
      await readingWithNoFence();
      await stopReading();
      // Committed and still ahead in the stream: the first recount sees those of its organization, and its fence leaves them out.
      const unread = [...(await insertAttachments(2)), ...(await insertAttachments(2, smallOrganizationId))];
      await rebuildSyncCounters('requested', [organizationId]);
      const first = await generationOf(organizationId);
      unread.push(...(await insertAttachments(1)), ...(await insertAttachments(1, smallOrganizationId)));

      await rebuildSyncCounters('requested', [smallOrganizationId]);

      expect((await syncState()).fence?.organizationIds?.toSorted()).toEqual([organizationId, smallOrganizationId].sort());
      expect(await generationOf(organizationId)).toBeGreaterThan(first);
      await readAgain();
      await recorded(unread);
      await fencePassed();
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
      expect((await counts(smallOrganizationId))['e:c:attachment']).toBe(await existingAttachments(smallOrganizationId));
      expect(await verifySyncCounters()).toEqual([]);
    }, 90_000);

    it('rebuilds lost counters from the tables, and must not count a change twice that the count already saw', async () => {
      await readingWithNoFence();
      await stopReading();
      // Committed, and still ahead in the stream: the next subscription delivers them.
      const unread = await insertAttachments(2);
      // What a truncate or a partial restore does to the table.
      await cdcDb.execute(sql`TRUNCATE channel_counters`);
      const before = await generation();

      await rebuildSyncCounters('lost_counters', null);

      const existing = await existingAttachments();
      expect((await counts())['e:c:attachment']).toBe(existing);
      expect((await counts()).sequence).toBe(await highestSeq());
      expect(await generation()).toBeGreaterThan(before);
      expect(await lastIncident()).toMatchObject({ reason: 'lost_counters', generation: await generation() });

      await readAgain();
      await recorded(unread);
      const later = await insertAttachment();
      await recorded([later]);
      await fencePassed();

      // The two unread rows were in the count and add nothing; the row written after the rebuild adds one.
      expect((await counts())['e:c:attachment']).toBe(existing + 1);
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
      // Their activities and sequence values are recorded as always.
      expect(await recordedFor(unread)).toBe(2);
      expect(await verifySyncCounters()).toEqual([]);
    }, 90_000);

    it('must not replace the sync counters without their incident and their generation: a rebuild is one transaction', async () => {
      await readingWithNoFence();
      await stopReading();
      const before = await generation();
      const since = await dbNow();
      // No table gives this count: a rebuild that committed would change it.
      await setCounts({ 'e:c:attachment': 9999 });

      await withoutIncidents(() => expect(rebuildSyncCounters('requested', null)).rejects.toThrow());

      expect((await counts())['e:c:attachment']).toBe(9999);
      expect(await generation()).toBe(before);
      expect((await syncState()).fence).toBeNull();
      expect(fence.mode).toBeNull();

      // Positive control: the same rebuild with its incident.
      await rebuildSyncCounters('requested', null);
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
      expect(await generation()).toBeGreaterThan(before);
      expect(await rebuildsSince(since)).toEqual(['requested']);
    }, 60_000);

    it.each([
      ['every organization', null],
      ['one organization', [organizationId]],
    ])(
      'rebuilds %s again at its start when CDC ended inside the fence of that rebuild',
      async (_which, rebuilt) => {
        await readingWithNoFence();
        await stopReading();
        // Committed and still ahead in the stream: the rebuild's recount sees them, and its fence leaves them out.
        const unread = await insertAttachments(2);
        await rebuildSyncCounters('requested', rebuilt);
        const since = await dbNow();
        // The process ends here: what it held in memory is gone, and the fence in `sync_state` stays.
        fence.close();
        expect((await syncState()).fence).not.toBeNull();

        await runFullResets(false);
        // The second call stands for the subscription after the first.
        await runFullResets(false);

        expect(await incidentsSince(since)).toMatchObject([{ reason: 'interrupted', organizationIds: rebuilt }]);
        await readAgain();
        await recorded(unread);
        await fencePassed();
        // Without the second rebuild no fence would know the two rows: they would count once more.
        expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
        expect(await verifySyncCounters()).toEqual([]);
      },
      90_000,
    );

    it('must not rebuild at its start when the stream had passed the rebuild', async () => {
      await readingWithNoFence();
      await rebuildSyncCounters('requested', null);
      await fencePassed();
      await stopReading();
      const since = await dbNow();

      await runFullResets(false);

      expect(await rebuildsSince(since)).toEqual([]);
    }, 60_000);

    it('must not start a verify while a rebuild runs: one counter operation at a time', async () => {
      await readingWithNoFence();

      const rebuilding = rebuildSyncCounters('requested', null);
      const verified = await verifySyncCounters();
      await rebuilding;

      expect(verified).toBeNull();
      // Positive control: once the stream has passed the rebuild, a verify runs.
      await fencePassed();
      expect(await verifySyncCounters()).toEqual([]);
    }, 60_000);

    it('leaves a verify that is asked for waiting when the sync counters are rebuilt meanwhile', async () => {
      await readingWithNoFence();
      await requestSyncCounters(cdcDb, 'verify');

      await rebuildSyncCounters('lost_counters', null);

      // The rebuild leaves the verify request open: the requester still gets a verify's result.
      expect(await findSyncCounterRequest(cdcDb)).toBe('verify');
      await clearSyncCounterRequest(cdcDb, 'verify');
    }, 60_000);
  });

  describe('full resets, between two subscriptions', () => {
    const rejected = Object.assign(new Error('null value in column "organization_id"'), { code: '23502' });

    /** Runs `fn` while CDC is stuck on one change for longer than health allows. */
    const whileStalled = async (fn: () => Promise<void>) => {
      replicationState.recordFailure('0/AB', rejected);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + resourceLimits.health.stuckUnhealthyMs + 1000);
      try {
        await fn();
      } finally {
        vi.useRealTimers();
      }
    };
    const confirmedPosition = async () =>
      (
        await cdcDb.execute<{ lsn: string }>(
          sql`SELECT confirmed_flush_lsn::text AS lsn FROM pg_replication_slots WHERE slot_name = ${env.CDC_SLOT_NAME}`,
        )
      ).rows[0]?.lsn;

    it('rebuilds when a slot had to be made on a database with a history', async () => {
      await readingWithNoFence();
      await stopReading();
      const since = await dbNow();

      await runFullResets(true);

      expect(await rebuildsSince(since)).toEqual(['lost_slot']);
    }, 60_000);

    it('rebuilds when the counters are gone', async () => {
      await stopReading();
      await cdcDb.execute(sql`TRUNCATE channel_counters`);
      const since = await dbNow();

      await runFullResets(false);

      expect(await rebuildsSince(since)).toEqual(['lost_counters']);
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
    }, 60_000);

    it('does nothing when nothing is lost (positive control)', async () => {
      await stopReading();
      const since = await dbNow();

      await runFullResets(false);

      expect(await rebuildsSince(since)).toEqual([]);
    }, 60_000);

    it('must not give up the backlog of a CDC process stuck on a change: it keeps its position, reports unhealthy and reads the backlog once the change passes', async () => {
      await readingWithNoFence();
      await stopReading();
      const backlog = await insertAttachments(2);
      const since = await dbNow();
      const position = await confirmedPosition();

      await whileStalled(async () => {
        expect(await findReplicationSlot()).toBe('present');
        await runFullResets(false);
        expect(gradeHealth().status).toBe('unhealthy');
        expect(gradeHealth().reasons).toContain('reading_again');
      });

      expect(await rebuildsSince(since)).toEqual([]);
      expect(await confirmedPosition()).toBe(position);
      expect(replicationState.failure).toMatchObject({ position: '0/AB', error: rejected.message });

      // The change passes: the slot still holds the backlog, and the first acknowledgement ends the failure.
      await readAgain();
      await recorded(backlog);
      await waitFor(() => replicationState.failure === null, 10_000, 'the failure behind CDC');
    }, 90_000);

    it('drops the slot once the WAL reaches its bound, as of a CDC process stuck on a change, and rebuilds the sync counters as for a lost slot', async () => {
      await readingWithNoFence();
      await stopReading();
      const backlog = await insertAttachments(2);
      const since = await dbNow();

      await whileStalled(async () => {
        const { walLagUnhealthyBytes } = resourceLimits.health;
        Object.assign(resourceLimits.health, { walLagUnhealthyBytes: 1 });
        expect(await findReplicationSlot()).toBe('missing');
        Object.assign(resourceLimits.health, { walLagUnhealthyBytes });
        await createReplicationSlot();
        await runFullResets(true);
      });

      // The incident keeps the failure: where CDC stood, and why.
      const [incident, ...others] = await incidentsSince(since);
      expect(others).toEqual([]);
      expect(incident).toMatchObject({ reason: 'lost_slot', positionFrom: '0/AB', error: rejected.message });
      expect(replicationState.failure).toBeNull();
      expect(cdcMetrics.lagBytes).toBeLessThan(resourceLimits.health.walLagUnhealthyBytes);

      await readAgain();
      const later = await insertAttachment();
      await recorded([later]);
      await fencePassed();

      // The backlog was in the old slot: no activity for it. The tables still hold its rows, so the count does too.
      expect(await recordedFor(backlog)).toBe(0);
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
      expect(await verifySyncCounters()).toEqual([]);
    }, 90_000);

    it('rebuilds at its next start when the rebuild for a slot it had to make did not commit', async () => {
      await readingWithNoFence();
      await stopReading();
      await cdcDb.execute(sql`SELECT pg_drop_replication_slot(${env.CDC_SLOT_NAME})`);

      // Asked for before the slot exists: a CDC process that dies right after making it finds the request.
      expect(await findReplicationSlot()).toBe('missing');
      await createReplicationSlot();
      expect(await findSyncCounterRequest(cdcDb)).toBe('rebuild');

      // The rebuild for the new slot does not commit, and the next attempt finds the slot present.
      await withoutIncidents(() => expect(runFullResets(true)).rejects.toThrow());
      const since = await dbNow();
      await runFullResets(false);

      expect(await rebuildsSince(since)).toEqual(['requested']);
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
      expect((await counts())['e:c:attachment']).toBe(await existingAttachments());
    }, 60_000);

    it('must not take the request of a lost slot as done when a rebuild of one organization commits', async () => {
      await readingWithNoFence();
      await stopReading();
      await requestSyncCounters(cdcDb, 'rebuild');

      await rebuildSyncCounters('bulk_write', [organizationId]);

      expect(await findSyncCounterRequest(cdcDb)).toBe('rebuild');
      await runFullResets(false);
      expect(await lastIncident()).toMatchObject({ reason: 'requested', organizationIds: null });
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
    }, 90_000);

    it('completes a request with the rebuild a full reset starts: one rebuild, not two', async () => {
      await stopReading();
      await requestSyncCounters(cdcDb, 'rebuild');
      await cdcDb.execute(sql`TRUNCATE channel_counters`);
      const since = await dbNow();

      await runFullResets(false);
      // The second call stands for the subscription after the first.
      await runFullResets(false);

      expect(await rebuildsSince(since)).toEqual(['lost_counters']);
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
    }, 60_000);
  });

  describe('requests, completed while CDC reads', () => {
    it('verifies when asked through the sync state, as `pnpm sync verify` does', async () => {
      await readingWithNoFence();
      const before = await dbNow();
      const since = await requestSyncCounters(cdcDb, 'verify');

      startCounterVerifySchedule();
      try {
        expect(await awaitSyncCounterResult(cdcDb, 'verify', since, 30)).toEqual({
          responded: true,
          differences: [],
          generation: await generation(),
        });
        await waitFor(async () => (await findSyncCounterRequest(cdcDb)) === null, 5000, 'the request taken out');
      } finally {
        stopCounterVerifySchedule();
      }

      expect(await rebuildsSince(before)).toEqual([]);
    }, 60_000);

    it('responds to a verify that found the sync counters wrong with what differed, after it rebuilt them', async () => {
      await readingWithNoFence();
      const existing = await existingAttachments();
      await setCounts({ 'e:c:attachment': existing + 3 });
      const since = await requestSyncCounters(cdcDb, 'verify');

      await processSyncCounterRequests();

      const result = await awaitSyncCounterResult(cdcDb, 'verify', since, 5);
      expect(result).toEqual({
        responded: true,
        differences: [{ channelId: organizationId, key: 'e:c:attachment', stored: existing + 3, counted: existing }],
        generation: await generation(),
      });
      expect(await rebuildsSince(since)).toEqual(['wrong_counters']);
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
      expect((await counts())['e:c:attachment']).toBe(existing);
    }, 60_000);

    it('rebuilds when asked through the sync state, as `pnpm sync rebuild` does, and must not end the subscription for it', async () => {
      await readingWithNoFence();
      const replicationClient = replicationState.client;
      const since = await requestSyncCounters(cdcDb, 'rebuild');

      await processSyncCounterRequests();

      expect(await awaitSyncCounterResult(cdcDb, 'rebuild', since, 5)).toEqual({ responded: true, differences: [], generation: await generation() });
      expect(await rebuildsSince(since)).toEqual(['requested']);
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
      expect(replicationState.client).toBe(replicationClient);
      expect(replicationState.subscribed).toBe(true);
      await fencePassed();
      expect(await verifySyncCounters()).toEqual([]);
    }, 60_000);

    it('starts a rebuild that is asked for while a verify counts: it need not wait for a count of minutes', async () => {
      await readingWithNoFence();
      const since = await dbNow();
      // The first lock of a rebuild, held until its commit.
      const rebuildStarted = async () =>
        (await cdcDb.execute<{ pid: number }>(sql`SELECT pid FROM pg_locks WHERE relation = 'sync_state'::regclass AND granted`)).rows.length > 0;

      let running: Promise<unknown> = Promise.resolve();
      await whileRecountsWait(async () => {
        const verifying = verifySyncCounters();
        await waitFor(() => fence.mode === 'verify', 5000, 'the verify took its snapshot');
        await requestSyncCounters(cdcDb, 'rebuild');

        running = Promise.all([verifying, processSyncCounterRequests()]);

        await waitFor(rebuildStarted, 5000, 'the rebuild started beside the count of the verify');
        // Written into the snapshot of the rebuild, this row would fail it at its end: the request waits for the commit.
        const asked = requestSyncCounters(cdcDb, 'verify');
        await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, 200))]);
        running = Promise.all([running, asked]);
      });
      await running;

      expect(await rebuildsSince(since)).toEqual(['requested']);
      expect(await findSyncCounterRequest(cdcDb)).toBe('verify');
      await clearSyncCounterRequest(cdcDb, 'verify');
      await fencePassed();
      expect(await verifySyncCounters()).toEqual([]);
    }, 60_000);

    it('must not skip the daily verify on a day CDC could not read at its hour', async () => {
      await readingWithNoFence();
      await stopReading();
      const since = await dbNow();

      // A whole day ahead passes the verify hour at any time of day.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 24 * 60 * 60e3);
      try {
        await processSyncCounterRequests();
      } finally {
        vi.useRealTimers();
      }

      // Without a subscription no verify runs: the request stays.
      expect(await findSyncCounterRequest(cdcDb)).toBe('verify');
      expect(((await syncState()).respondedAt ?? '') > since).toBe(false);

      await readAgain();
      await processSyncCounterRequests();

      expect(((await syncState()).respondedAt ?? '') > since).toBe(true);
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
      // Asked for once that day: the next poll writes no second request.
      await processSyncCounterRequests();
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
    }, 60_000);

    it('must not repeat a verify that cannot finish: it gives its request up without a response, and the next night verifies again', async () => {
      await readingWithNoFence();
      const since = await requestSyncCounters(cdcDb, 'verify');
      // No recount can finish without a table it reads.
      await cdcDb.execute(sql`ALTER TABLE invitations RENAME TO invitations_away`);
      try {
        await processSyncCounterRequests();
      } finally {
        await cdcDb.execute(sql`ALTER TABLE invitations_away RENAME TO invitations`);
      }

      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
      expect(await awaitSyncCounterResult(cdcDb, 'verify', since, 0)).toMatchObject({ responded: false });
      expect(fence.mode).toBeNull();
      // Positive control: a verify that is asked for again finishes.
      expect(await verifySyncCounters()).toEqual([]);
    }, 60_000);

    it('must not replace a request that waits when the daily verify is asked for', async () => {
      await stopReading();
      await requestSyncCounters(cdcDb, 'rebuild');

      await requestSyncCounters(cdcDb, 'verify', { unlessRequested: true });

      expect(await findSyncCounterRequest(cdcDb)).toBe('rebuild');
      // Positive control: with nothing asked for, the verify is.
      await clearSyncCounterRequest(cdcDb, 'rebuild');
      await requestSyncCounters(cdcDb, 'verify', { unlessRequested: true });
      expect(await findSyncCounterRequest(cdcDb)).toBe('verify');
      await clearSyncCounterRequest(cdcDb, 'verify');
    }, 60_000);

    it('takes a request back that no CDC process responded to in time', async () => {
      await stopReading();
      const since = await requestSyncCounters(cdcDb, 'verify');

      const result = await awaitSyncCounterResult(cdcDb, 'verify', since, 1);

      expect(result).toMatchObject({ responded: false, differences: [] });
      expect(await findSyncCounterRequest(cdcDb)).toBeNull();
    }, 60_000);
  });
});
