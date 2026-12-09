import { randomBytes, randomUUID } from 'node:crypto';
import { eq, inArray, or, sql } from 'drizzle-orm';
import { type Pgoutput, PgoutputPlugin } from 'pg-logical-replication';
import { appConfig, hierarchy } from 'shared';
import { activityContextPrefix, securityEventPrefix } from 'shared/sync/replication';
import { generateId } from 'shared/utils/entity-id';
import { nanoidTenant } from 'shared/utils/nanoid';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { activitiesTable } from '#/modules/activities/activities-db';
import type { WriteContext } from '#/modules/activities/activity-messages';
import { actorsTable } from '#/modules/actors/actors-db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockAttachment } from '#/modules/attachment/attachment-mocks';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { usersTable } from '#/modules/user/user-db';
import { mockUser } from '#/modules/user/user-mocks';
import { cdcPublicationName } from '../../constants';
import { generateActivityId, securityEventId } from '../../lib/api-messages';
import { cdcDb } from '../../lib/db';
import { replicationState } from '../../lib/replication-state';
import { wsClient } from '../../network/websocket-client';
import { collectMessage, drainBuffers, flushHasFailed, resetBuffers } from '../../pipeline/collect-message';
import { parseMessage } from '../../pipeline/parse-message';
import { recordAndHandOver } from '../../pipeline/record-flush';
import type { PendingChange } from '../../types';
import { dmlMessage, pendingChange } from '../factories';
import { type AttachmentHome, seedAttachmentHome } from './pipeline-harness';

/** Whether the database holds the migrated schema these tests write to. */
async function probeReady(): Promise<boolean> {
  try {
    await cdcDb.execute(sql`SELECT apply_count_deltas('{}'::jsonb, '{}'::jsonb)`);
    return true;
  } catch {
    return false;
  }
}

const ready = await probeReady();

/** A flush records activity rows, sequence positions, counters and row stamps in one transaction. */
describe.skipIf(!ready)('Recording a flush (integration)', () => {
  const tenantId = nanoidTenant();
  const organizationId = generateId();
  const attachmentIds: string[] = [];
  let home: AttachmentHome;
  let lsnCounter = 0x1000;
  const committedAt = new Map<string, string>();
  /** Product messages CDC sent to the API. */
  let handedOver: { subjectIds: unknown[]; activityIds: string[]; seqs: (number | undefined)[] }[] = [];

  beforeAll(async () => {
    await cdcDb.execute(sql`INSERT INTO tenants (id, name) VALUES (${tenantId}, ${`flush-${tenantId}`})`);
    await cdcDb
      .insert(organizationsTable)
      .values({ ...mockOrganization(), id: organizationId, tenantId, slug: `flush-${tenantId}`, createdBy: null });
    home = await seedAttachmentHome({ id: organizationId, tenantId });
    // No API in this test: the socket counts as open, and what CDC sends is collected.
    vi.spyOn(wsClient, 'whenConnected').mockResolvedValue();
    vi.spyOn(wsClient, 'send');
  });

  beforeEach(() => {
    handedOver = [];
    vi.mocked(wsClient.send).mockImplementation((payload: unknown) => {
      const { rows } = payload as { rows?: { activityId: string; seq?: number; rowData: { id?: unknown } }[] };
      if (!rows) return;
      handedOver.push({
        subjectIds: rows.map((row) => row.rowData.id),
        activityIds: rows.map((row) => row.activityId),
        seqs: rows.map((row) => row.seq),
      });
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (attachmentIds.length) {
      await cdcDb.delete(activitiesTable).where(inArray(activitiesTable.subjectId, attachmentIds));
      await cdcDb.delete(attachmentsTable).where(inArray(attachmentsTable.id, attachmentIds));
    }
    await home.remove();
    await cdcDb.execute(sql`DELETE FROM channel_counters WHERE channel_key = ${organizationId}`);
    await cdcDb.delete(organizationsTable).where(eq(organizationsTable.id, organizationId));
    await cdcDb.execute(sql`DELETE FROM tenants WHERE id = ${tenantId}`);
  });

  /** Activity ids derive from the LSN: one LSN is one change. */
  const nextLsn = () => `0/${(lsnCounter++).toString(16).toUpperCase()}`;

  const attachmentValues = () => {
    const id = generateId();
    attachmentIds.push(id);
    return {
      ...mockAttachment(`flush:${id}`),
      id,
      tenantId,
      organizationId,
      ...home.columns,
      createdBy: null,
      updatedBy: null,
      deletedBy: null,
      seq: 0,
    };
  };

  const insertAttachment = async (): Promise<string> => {
    const values = attachmentValues();
    await cdcDb.insert(attachmentsTable).values(values);
    return values.id;
  };

  /** What CDC's slot would deliver of the WAL that `write` adds; slot names are one namespace per server. */
  const captureStream = async (write: () => Promise<void>): Promise<{ lsn: string; message: Pgoutput.Message }[]> => {
    const slot = `cdc_stream_${Date.now()}`;
    await cdcDb.execute(sql`SELECT pg_create_logical_replication_slot(${slot}, 'pgoutput')`);
    try {
      await write();
      const changes = await cdcDb.execute<{ lsn: string; data: Buffer }>(
        sql`SELECT lsn, data FROM pg_logical_slot_peek_binary_changes(${slot}, NULL, NULL, 'proto_version', '1', 'publication_names', ${cdcPublicationName}, 'messages', 'true')`,
      );
      const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: [cdcPublicationName], messages: true });
      return changes.rows.map(({ lsn, data }) => ({ lsn, message: plugin.parse(data) }));
    } finally {
      await cdcDb.execute(sql`SELECT pg_drop_replication_slot(${slot})`);
    }
  };

  const deliver = async (stream: { lsn: string; message: Pgoutput.Message }[]) => {
    for (const { lsn, message } of stream) await collectMessage(lsn, message);
    await drainBuffers();
  };

  /** The row as pgoutput delivers it: snake_case columns. */
  const storedRow = async (id: string) => (await cdcDb.execute<Record<string, unknown>>(sql`SELECT * FROM attachments WHERE id = ${id}`)).rows[0];

  const changeFor = async (tag: 'insert' | 'update', id: string, lsn: string, oldRow?: Record<string, unknown>): Promise<PendingChange> => {
    const result = parseMessage(dmlMessage(tag, 'attachments', await storedRow(id), oldRow));
    if (!result) throw new Error(`The parser dropped the ${tag} of ${id}`);
    // The transaction buffer stamps an activity with its transaction's commit time: the same on every delivery.
    const committed = committedAt.get(lsn) ?? new Date().toISOString();
    committedAt.set(lsn, committed);
    result.activity.createdAt = committed;
    return pendingChange(lsn, result);
  };

  const counts = async () =>
    ((await cdcDb.execute<{ counts: Record<string, number> }>(sql`SELECT counts FROM channel_counters WHERE channel_key = ${organizationId}`)).rows[0]
      ?.counts ?? {}) as Record<string, number>;

  const activityIdsOf = async (ids: string[]) =>
    (
      await cdcDb.select({ id: activitiesTable.id }).from(activitiesTable).where(inArray(activitiesTable.subjectId, ids)).orderBy(activitiesTable.id)
    ).map((row) => row.id);
  const activitiesOf = async (ids: string[]) => (await activityIdsOf(ids)).length;

  const seqOf = async (id: string) => Number((await storedRow(id)).seq);

  it('records a change once however often it is delivered, and notifies each time', async () => {
    const [first, second] = [await insertAttachment(), await insertAttachment()];
    const lsns = [nextLsn(), nextLsn()];
    const delivery = async () => [[await changeFor('insert', first, lsns[0])], [await changeFor('insert', second, lsns[1])]];
    const before = await counts();

    await recordAndHandOver(await delivery());

    const recorded = await counts();
    expect(await activitiesOf([first, second])).toBe(2);
    expect(recorded['e:c:attachment']).toBe((before['e:c:attachment'] ?? 0) + 2);
    expect(recorded.sequence).toBe((before.sequence ?? 0) + 2);
    // Commit order is sequence order.
    expect(await seqOf(second)).toBe((await seqOf(first)) + 1);
    const notified = handedOver.flatMap((message) => message.seqs);
    expect(notified).toEqual([recorded.sequence - 1, recorded.sequence]);
    // Two source transactions in one message: each row carries the activity it was recorded as.
    expect(handedOver).toHaveLength(1);
    expect(handedOver[0].activityIds).toEqual(await activityIdsOf([first, second]));

    // The same changes again, as after a restart that read from an unacknowledged position.
    handedOver = [];
    await recordAndHandOver(await delivery());

    expect(await activitiesOf([first, second])).toBe(2);
    expect(await counts()).toEqual(recorded);
    expect(await seqOf(second)).toBe(recorded.sequence);
    // The API gets the rows again, with the positions they already hold: a repeated message is safe.
    expect(handedOver.flatMap((message) => message.seqs)).toEqual([recorded.sequence - 1, recorded.sequence]);
  });

  it('records every row of one WAL record, which share an LSN', async () => {
    const [first, second, third] = [await insertAttachment(), await insertAttachment(), await insertAttachment()];
    const lsn = nextLsn();
    // A COPY writes a page of rows in one record: their index in the transaction tells their changes apart.
    const commitLsn = nextLsn();
    const delivery = async () => [
      await Promise.all([first, second, third].map(async (id, index) => ({ ...(await changeFor('insert', id, lsn)), commitLsn, index }))),
    ];
    const before = await counts();

    await recordAndHandOver(await delivery());

    const recorded = await counts();
    expect(await activitiesOf([first, second, third])).toBe(3);
    expect(recorded['e:c:attachment']).toBe((before['e:c:attachment'] ?? 0) + 3);
    expect([await seqOf(first), await seqOf(second), await seqOf(third)]).toEqual([recorded.sequence - 2, recorded.sequence - 1, recorded.sequence]);

    await recordAndHandOver(await delivery());

    expect(await activitiesOf([first, second, third])).toBe(3);
    expect(await counts()).toEqual(recorded);
  });

  it('stamps a row created and edited in one flush with its last position', async () => {
    const id = await insertAttachment();
    const created = await changeFor('insert', id, nextLsn());
    const oldRow = await storedRow(id);
    await cdcDb.execute(sql`
      UPDATE attachments SET name = 'renamed', updated_at = now() WHERE id = ${id}
    `);
    const edited = await changeFor('update', id, nextLsn(), oldRow);
    const before = await counts();

    // Two source transactions, flushed together: the create comes first in the WAL.
    await recordAndHandOver([[created], [edited]]);

    const recorded = await counts();
    expect(recorded.sequence).toBe((before.sequence ?? 0) + 2);
    expect(recorded['e:c:attachment']).toBe((before['e:c:attachment'] ?? 0) + 1);
    expect(await seqOf(id)).toBe(recorded.sequence);
    expect(created.seq).toBe(recorded.sequence - 1);
    expect(edited.seq).toBe(recorded.sequence);
  });

  it('must not take an unchanged TOASTed value for a change of its column', async () => {
    const id = await insertAttachment();
    // Random text does not compress, so Postgres stores it out of line.
    const description = randomBytes(12_000).toString('base64');
    await cdcDb.execute(sql`UPDATE attachments SET description = ${description} WHERE id = ${id}`);
    // A slot of its own, made after that write, reads only the update below. Slot names are one namespace per server.
    const slot = `cdc_toast_${Date.now()}`;
    await cdcDb.execute(sql`SELECT pg_create_logical_replication_slot(${slot}, 'pgoutput')`);
    try {
      await cdcDb.execute(sql`UPDATE attachments SET name = 'toasted', updated_at = now() WHERE id = ${id}`);
      const changes = await cdcDb.execute<{ data: Buffer }>(
        sql`SELECT data FROM pg_logical_slot_peek_binary_changes(${slot}, NULL, NULL, 'proto_version', '1', 'publication_names', ${cdcPublicationName})`,
      );
      const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: [cdcPublicationName] });
      const [update] = changes.rows.flatMap(({ data }) => {
        const message = plugin.parse(data);
        return message.tag === 'update' && message.new.id === id ? [{ message, size: data.length }] : [];
      });

      // Postgres sends the value only in the old row; the replication client copies it into the new row.
      expect(update.size).toBeLessThan(description.length * 1.5);
      expect(update.message.new.description).toBe(description);
      expect(parseMessage(update.message)?.activity.changedFields?.toSorted()).toEqual(['name', 'updatedAt']);
    } finally {
      await cdcDb.execute(sql`SELECT pg_drop_replication_slot(${slot})`);
    }
  });

  it('records nothing of a flush that fails, and nothing twice when it is read again', async () => {
    const [good, bad] = [await insertAttachment(), await insertAttachment()];
    const goodChange = await changeFor('insert', good, nextLsn());
    const badChange = await changeFor('insert', bad, nextLsn());
    // A product row without an organization cannot be given a sequence position.
    badChange.result.activity.organizationId = null;
    const before = await counts();

    await expect(recordAndHandOver([[goodChange], [badChange]])).rejects.toThrow('No organization');

    // One transaction for the whole flush: the good change waits with the one that failed.
    expect(await activitiesOf([good, bad])).toBe(0);
    expect(await counts()).toEqual(before);
    expect(await seqOf(good)).toBe(0);
    expect(handedOver).toEqual([]);

    // Read again, still failing: nothing changes however often.
    await expect(recordAndHandOver([[goodChange], [badChange]])).rejects.toThrow('No organization');
    expect(await counts()).toEqual(before);

    // Once the cause is gone the same changes are recorded, once.
    badChange.result.activity.organizationId = organizationId;
    await recordAndHandOver([[goodChange], [badChange]]);

    const recorded = await counts();
    expect(await activitiesOf([good, bad])).toBe(2);
    expect(recorded['e:c:attachment']).toBe((before['e:c:attachment'] ?? 0) + 2);
  });

  it('records a security event exactly once when it is read again, beside a commit that starts where the event ends', async () => {
    const at = new Date().toISOString();
    const event = { source: 'none', actorId: null, proofType: null, proofId: null, requestId: null, traceId: null, context: null };
    const body = JSON.stringify({ ...event, type: 'auth.sign_in', category: 'auth', outcome: 'failed', at, tenantId });
    let stream: { lsn: string; message: Pgoutput.Message }[] = [];
    let position: string | null = null;
    // Any other WAL between the event and the commit moves the commit: the write is tried again until the two meet.
    for (let attempt = 0; attempt < 5 && position === null; attempt++) {
      const values = attachmentValues();
      stream = await captureStream(() =>
        cdcDb.transaction(async (tx) => {
          await tx.insert(attachmentsTable).values(values);
          await cdcDb.execute(sql`SELECT pg_logical_emit_message(false, ${securityEventPrefix}, ${body}, true)`);
        }),
      );
      const messageLsn = stream.flatMap(({ message }) => (message.tag === 'message' ? [message.messageLsn] : []))[0];
      const commitLsn = stream.flatMap(({ message }) => (message.tag === 'begin' ? [message.commitLsn] : []))[0];
      if (messageLsn === commitLsn) position = messageLsn;
    }
    if (!position) throw new Error('The commit never started where the event ended');
    const ids = [securityEventId(position), generateActivityId({ commitLsn: position, index: 0 })];
    const recorded = async () =>
      (await cdcDb.select({ id: activitiesTable.id }).from(activitiesTable).where(inArray(activitiesTable.id, ids))).map((row) => row.id).toSorted();

    try {
      // The API refuses the attachment once recorded: nothing is acknowledged, and the subscription reads it all again.
      vi.mocked(wsClient.send).mockImplementationOnce(() => {
        throw new Error('The API is not reachable');
      });
      await deliver(stream);
      expect(flushHasFailed()).toBe(true);

      await resetBuffers();
      await deliver(stream);

      expect(flushHasFailed()).toBe(false);
      // One row each, under two ids: the event's time comes from its body, the same on every delivery.
      expect(await recorded()).toEqual(ids.toSorted());
      const [eventRow] = await cdcDb.select().from(activitiesTable).where(eq(activitiesTable.id, ids[0]));
      expect(eventRow).toMatchObject({ type: 'auth.sign_in', category: 'auth', outcome: 'failed', action: null, tenantId, createdAt: at });
    } finally {
      replicationState.reset();
      await cdcDb.delete(activitiesTable).where(inArray(activitiesTable.id, ids));
    }
  });

  it('names the actor of the write context on a delete, and none on a grant written without one', async () => {
    const userId = generateId();
    await cdcDb.insert(actorsTable).values({ id: userId, kind: 'user' });
    await cdcDb.insert(usersTable).values({ ...mockUser(), id: userId });
    const membershipId = generateId();
    // The user wrote the membership last, and another user removes it.
    await cdcDb.insert(membershipsTable).values({
      id: membershipId,
      tenantId,
      channelType: 'organization',
      channelId: organizationId,
      userId,
      organizationId,
      role: hierarchy.getLeastPrivilegedRole('organization'),
      displayOrder: 1,
      createdBy: userId,
      updatedBy: userId,
    });
    const context: WriteContext = {
      source: 'request',
      actorId: generateId(),
      proofType: 'session',
      proofId: generateId(),
      requestId: randomUUID(),
      traceId: randomBytes(16).toString('hex'),
      context: { country: 'NL' },
    };
    const systemRoleId = generateId();

    try {
      const stream = await captureStream(async () => {
        await cdcDb.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_logical_emit_message(true, ${activityContextPrefix}, ${JSON.stringify(context)})`);
          await tx.delete(membershipsTable).where(eq(membershipsTable.id, membershipId));
        });
        // A system role assigned by SQL, like from a console: no context, and the row names no writer.
        await cdcDb.insert(systemRolesTable).values({ id: systemRoleId, userId, role: appConfig.systemRoles[0] });
      });
      await deliver(stream);

      const rows = await cdcDb
        .select()
        .from(activitiesTable)
        .where(or(eq(activitiesTable.subjectId, membershipId), eq(activitiesTable.subjectId, systemRoleId)));
      const bySubject = new Map(rows.map((row) => [row.subjectId, row]));
      const { actorId, ...recorded } = context;
      expect(bySubject.get(membershipId)).toMatchObject({ type: 'membership.deleted', category: 'access', actorId, ...recorded });
      expect(bySubject.get(systemRoleId)).toMatchObject({
        type: 'system_role.created',
        actorId: null,
        source: 'none',
        proofId: null,
        requestId: null,
      });
    } finally {
      await cdcDb.delete(activitiesTable).where(or(eq(activitiesTable.subjectId, membershipId), eq(activitiesTable.subjectId, systemRoleId)));
      await cdcDb.delete(systemRolesTable).where(eq(systemRolesTable.id, systemRoleId));
      await cdcDb.delete(membershipsTable).where(eq(membershipsTable.id, membershipId));
      await cdcDb.delete(usersTable).where(eq(usersTable.id, userId));
      await cdcDb.delete(actorsTable).where(eq(actorsTable.id, userId));
    }
  });

  it('rejects a flush the API did not take, after recording it, and hands it over when it is read again', async () => {
    const id = await insertAttachment();
    const change = await changeFor('insert', id, nextLsn());
    const before = await counts();
    vi.mocked(wsClient.send).mockImplementationOnce(() => {
      throw new Error('The API is not reachable');
    });

    await expect(recordAndHandOver([[change]])).rejects.toThrow('The API is not reachable');

    const recorded = await counts();
    expect(await activitiesOf([id])).toBe(1);

    // The stream is read again from the unacknowledged position: recorded once, handed over now.
    await recordAndHandOver([[change]]);

    expect(await counts()).toEqual(recorded);
    expect(recorded['e:c:attachment']).toBe((before['e:c:attachment'] ?? 0) + 1);
    expect(handedOver.flatMap((message) => message.subjectIds)).toEqual([id]);
  });

  it('hands rows that are no product to the API one at a time, in commit order', async () => {
    const [firstTenant, secondTenant] = [nanoidTenant(), nanoidTenant()];
    for (const id of [firstTenant, secondTenant]) await cdcDb.execute(sql`INSERT INTO tenants (id, name) VALUES (${id}, ${`order-${id}`})`);
    const tenantChange = async (tag: 'insert' | 'update', id: string): Promise<PendingChange> => {
      const row = (await cdcDb.execute<Record<string, unknown>>(sql`SELECT * FROM tenants WHERE id = ${id}`)).rows[0];
      // An update without a changed column is no change: the old row carries another name.
      const result = parseMessage(dmlMessage(tag, 'tenants', row, tag === 'update' ? { ...row, name: 'before' } : undefined));
      if (!result) throw new Error(`The parser dropped the ${tag} of tenant ${id}`);
      return pendingChange(nextLsn(), result);
    };

    try {
      // Sent per type and action, the second tenant's update would reach the API before its create.
      const changes = [
        await tenantChange('update', firstTenant),
        await tenantChange('insert', secondTenant),
        await tenantChange('update', secondTenant),
      ];
      const sent: { type: string; subjectId: string | null; rowId: unknown }[] = [];
      vi.mocked(wsClient.send).mockImplementation((payload: unknown) => {
        const { activity, rowData } = payload as { activity: { type: string; subjectId: string | null }; rowData?: { id: string } };
        sent.push({ type: activity.type, subjectId: activity.subjectId, rowId: rowData?.id });
      });

      await recordAndHandOver(changes.map((change) => [change]));

      // Each message carries its one whole row.
      expect(sent).toEqual([
        { type: 'tenant.updated', subjectId: firstTenant, rowId: firstTenant },
        { type: 'tenant.created', subjectId: secondTenant, rowId: secondTenant },
        { type: 'tenant.updated', subjectId: secondTenant, rowId: secondTenant },
      ]);
    } finally {
      await cdcDb.execute(sql`DELETE FROM activities WHERE subject_id IN (${firstTenant}, ${secondTenant})`);
      await cdcDb.execute(sql`DELETE FROM tenants WHERE id IN (${firstTenant}, ${secondTenant})`);
    }
  });

  it("records an organization's own update as about that organization, moves its `channel.updated` and no count, and hands the version to the API", async () => {
    const storedOrganization = async () =>
      (await cdcDb.execute<Record<string, unknown>>(sql`SELECT * FROM organizations WHERE id = ${organizationId}`)).rows[0];
    const oldRow = await storedOrganization();
    await cdcDb.execute(sql`UPDATE organizations SET name = 'renamed', updated_at = now() WHERE id = ${organizationId}`);
    const result = parseMessage(dmlMessage('update', 'organizations', await storedOrganization(), oldRow));
    if (!result) throw new Error('The parser dropped the update of the organization');
    const sent: unknown[] = [];
    vi.mocked(wsClient.send).mockImplementation((payload: unknown) => void sent.push(payload));
    const before = await counts();

    try {
      await recordAndHandOver([[pendingChange(nextLsn(), result)]]);

      const [activity] = await cdcDb.select().from(activitiesTable).where(eq(activitiesTable.subjectId, organizationId));
      expect(activity).toMatchObject({ type: 'organization.updated', organizationId });
      // The version moves on the organization's own row, and no count does: the recount counts no organization.
      const recorded = await counts();
      expect(recorded).toEqual({ ...before, 's:channel.updated': (before['s:channel.updated'] ?? 0) + 1 });
      // The API sends the live signal with this version: catchup returns it to a client that missed the signal.
      expect(sent).toMatchObject([
        { activity: { type: 'organization.updated', organizationId }, signalVersions: { 'channel.updated': recorded['s:channel.updated'] } },
      ]);
    } finally {
      await cdcDb.delete(activitiesTable).where(eq(activitiesTable.subjectId, organizationId));
    }
  });

  it('records a source transaction larger than one statement takes', async () => {
    const id = await insertAttachment();
    const template = await changeFor('insert', id, nextLsn());
    // 2,500 changes of one row: more than one chunk of activity rows, one row to stamp.
    const changes: PendingChange[] = Array.from({ length: 2500 }, () =>
      pendingChange(nextLsn(), { ...template.result, activity: { ...template.result.activity }, rowData: { ...template.result.rowData } }),
    );
    const before = await counts();

    await recordAndHandOver([changes]);

    expect(await activitiesOf([id])).toBe(2500);
    expect((await counts()).sequence).toBe((before.sequence ?? 0) + 2500);
    expect(await seqOf(id)).toBe((before.sequence ?? 0) + 2500);
  });
});
