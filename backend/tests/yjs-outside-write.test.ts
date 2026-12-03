import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { batchDeleteAttachments, updateAttachment } from 'sdk';
import { appConfig, type YjsDocScope } from 'shared';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import { buildYjsSeed } from 'shared/documents/yjs-seed';
import { testDatabaseUrl } from 'shared/testing/test-db';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { ActorContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { updateAttachmentOp } from '#/modules/attachment/operations/update-attachment';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { usersTable } from '#/modules/user/user-db';
import { descriptionToUpdate, stateToBlocksJson } from '#/modules/yjs/helpers/description-update';
import { yjsMaterializeWindow } from '#/modules/yjs/helpers/materialize-window';
import { decodeLogNotice, yjsLogChannel } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog, mergeState } from '#/modules/yjs/helpers/yjs-state';
import { appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { materializeDescriptionOp } from '#/modules/yjs/operations/materialize-description';
import { yjsDocumentsTable, yjsUpdatesTable } from '#/modules/yjs/yjs-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { defaultHeaders } from './fixtures';
import { adminDb, expectRefusal } from './helpers';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './security/helpers';
import { holdAttachmentRow, lockWaiters, seedAttachment } from './security/yjs-helpers';
import { createAppClient } from './test-client';
import { setTestConfig } from './test-utils';

/** A seed's state, for tests that need a document's first state and not its generation. */
const seedState = (description: string | null) =>
  buildYjsSeed({ entityType: 'attachment', entityId: '00000000-0000-7000-8000-000000005eed' }, description).state;

setTestConfig({ enabledAuthStrategies: ['passkey'] });

/** A paragraph under a fixed id: a write that keeps the id keeps the block's elements. */
const block = (id: string, text: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] });

const description = (...blocks: object[]) => JSON.stringify(blocks);

/** The text of each top-level block a state holds. */
const texts = (state: Uint8Array | null) =>
  state
    ? (JSON.parse(stateToBlocksJson(state)) as { content: { text?: string }[] }[]).map((one) => one.content.map((part) => part.text ?? '').join(''))
    : [];

/** Top-level children of the editor's fragment: one block group for one document, two when two histories merged. */
const blockGroups = (state: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  const groups = doc.getXmlFragment(yjsFragmentName).length;
  doc.destroy();
  return groups;
};

/**
 * A description written outside the relay (REST, an MCP tool) becomes a server-origin update of the entity's live
 * document, in the writing transaction, and the relays hear of it at commit. Only a deletion retires the document. The
 * Yjs tables sit under RLS, so rows are arranged and read on the admin connection.
 */
describe.skipIf(appConfig.services.yjs.enabled === false)('Yjs outside writes', async () => {
  const call = await createAppClient();
  let tenant: TestTenant;
  let listener: pg.Client;
  const heard: string[] = [];
  const removals: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    tenant = await createTestTenant(call, 'yjs-outside-write');
    listener = new pg.Client({ connectionString: testDatabaseUrl });
    await listener.connect();
    listener.on('notification', ({ channel, payload }) => {
      if (channel === yjsLogChannel) heard.push(payload ?? '');
    });
    await listener.query(`LISTEN ${yjsLogChannel}`);
  });

  afterAll(async () => {
    await listener.end();
    for (const remove of removals) await remove();
    await clearSecurityTestData();
  });

  /** An attachment holding `initial`, with its document as the relay seeds it from the row unless `seeded` is false. */
  const arrange = async (initial: string, { seeded = true } = {}) => {
    const attachment = await seedAttachment(tenant, { description: initial });
    removals.push(async () => {
      await adminDb.delete(yjsUpdatesTable).where(eq(yjsUpdatesTable.entityId, attachment.id));
      await adminDb.delete(yjsDocumentsTable).where(eq(yjsDocumentsTable.entityId, attachment.id));
      await attachment.remove();
    });
    const scope: YjsDocScope = {
      entityType: 'attachment',
      entityId: attachment.id,
      tenantId: tenant.tenantId,
      organizationId: tenant.organization.id,
    };
    if (!seeded) return { attachment, scope, generation: '', seed: new Uint8Array() };
    // Each seed is a history of its own: an update that extends the document is diffed against this one.
    const seed = seedState(initial);
    const [row] = await adminDb
      .insert(yjsDocumentsTable)
      .values({ ...scope, state: Buffer.from(seed) })
      .returning({ generation: yjsDocumentsTable.generation });
    return { attachment, scope, generation: row.generation, seed };
  };

  /** The document as stored: its generation, its log oldest first, and base and log merged. */
  const stored = async (entityId: string) => {
    const [document] = await adminDb
      .select({ state: yjsDocumentsTable.state, generation: yjsDocumentsTable.generation })
      .from(yjsDocumentsTable)
      .where(eq(yjsDocumentsTable.entityId, entityId));
    const log = await adminDb
      .select({ id: yjsUpdatesTable.id, payload: yjsUpdatesTable.payload, userId: yjsUpdatesTable.userId })
      .from(yjsUpdatesTable)
      .where(eq(yjsUpdatesTable.entityId, entityId))
      .orderBy(asc(yjsUpdatesTable.id));
    const rows = log.map((row) => ({ ...row, payload: new Uint8Array(row.payload) }));
    const state = document ? mergeLog(new Uint8Array(document.state), rows).state : null;
    return { generation: document?.generation ?? null, rows, state };
  };

  const put = (entityId: string, written: string) =>
    call(updateAttachment, {
      path: { organizationId: tenant.organization.id, tenantId: tenant.tenantId, attachmentId: entityId },
      body: { ops: { description: written }, stx: mockStxFor('description') },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });

  /** A PUT of the name alone, which leaves the description to the row. */
  const putName = (entityId: string, name: string) =>
    call(updateAttachment, {
      path: { organizationId: tenant.organization.id, tenantId: tenant.tenantId, attachmentId: entityId },
      body: { ops: { name }, stx: mockStxFor('name') },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });

  /** The context an MCP tool call runs its operation in: the tenant's user acting in the organization. */
  const toolContext = async () => {
    const [user] = await baseDb.select().from(usersTable).where(eq(usersTable.id, tenant.user.id));
    const bindings = await baseDb.select().from(membershipsTable).where(eq(membershipsTable.userId, user.id));
    return {
      var: {
        user,
        userId: user.id,
        actor: { kind: 'user', id: user.id, bindings, scopes: null },
        isSystemAdmin: false,
        memberships: bindings,
        db: baseDb,
        tenantId: tenant.tenantId,
        organizationId: tenant.organization.id,
      },
    } as unknown as ActorContext; // a stand-in for the guards' context, with the fields the operation reads
  };

  /** The notices heard for one document. */
  const heardFor = (entityId: string) => heard.map(decodeLogNotice).filter((notice) => notice?.entityId === entityId);

  /** Returns once a notification sent now is heard: notifications arrive in commit order, so every earlier one has too. */
  const barrier = async () => {
    const token = `barrier-${randomUUID()}`;
    await adminDb.execute(sql`SELECT pg_notify(${yjsLogChannel}, ${token})`);
    await vi.waitUntil(() => heard.includes(token), { timeout: 5000, interval: 10 });
  };

  /** A relay append of a client's update, as the relay's storage makes it, held uncommitted until released. */
  const holdAppend = async (scope: YjsDocScope, update: Uint8Array, generation: string) => {
    const appended = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const done = baseDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${scope.tenantId}, true)`);
      const result = await appendYjsUpdate({ var: { db: tx } }, { doc: scope, update, userId: tenant.user.id, generation, notify: false });
      appended.resolve();
      await released.promise;
      return result;
    });
    await Promise.race([appended.promise, done]);
    return { release: () => released.resolve(), done };
  };

  it('appends nothing for an entity with no document, and seeds none (1)', async () => {
    const { attachment } = await arrange(description(block('a', 'original')), { seeded: false });
    const { response } = await put(attachment.id, description(block('a', 'rewritten elsewhere')));
    expect(response.status).toBe(200);
    expect((await attachment.read())?.description).toContain('rewritten elsewhere');
    expect(await stored(attachment.id)).toEqual({ generation: null, rows: [], state: null });
  });

  it('turns a write into one server-origin update of the live document, announced at commit, under the same generation (2, 8)', async () => {
    const { attachment, generation } = await arrange(description(block('a', 'original'), block('b', 'kept')));
    const written = description(block('a', 'rewritten elsewhere'), block('b', 'kept'));
    const { response } = await put(attachment.id, written);
    expect(response.status).toBe(200);

    const after = await stored(attachment.id);
    expect(after.generation).toBe(generation);
    expect(after.rows.map((row) => row.userId)).toEqual([null]);
    expect(after.state && stateToBlocksJson(after.state)).toBe(stateToBlocksJson(seedState(written)));
    expect((await attachment.read())?.description).toBe(written);

    await barrier();
    expect(heardFor(attachment.id)).toEqual([
      { tenantId: tenant.tenantId, entityType: 'attachment', entityId: attachment.id, logIds: [after.rows[0].id] },
    ]);
  });

  it('appends one update per write, and the document reads as the last (2)', async () => {
    const { attachment } = await arrange(description(block('a', 'one')));
    expect((await put(attachment.id, description(block('a', 'two')))).response.status).toBe(200);
    expect((await put(attachment.id, description(block('a', 'three'), block('b', 'and more')))).response.status).toBe(200);

    const after = await stored(attachment.id);
    expect(after.rows.map((row) => row.userId)).toEqual([null, null]);
    expect(texts(after.state)).toEqual(['three', 'and more']);
    expect(blockGroups(after.state!)).toBe(1);
  });

  it('appends nothing for a write that leaves the document as it is (3)', async () => {
    const initial = description(block('a', 'original'));
    const { attachment } = await arrange(initial);
    expect((await put(attachment.id, initial)).response.status).toBe(200);
    // The same blocks, serialized otherwise: the row changes, the document does not.
    expect((await put(attachment.id, JSON.stringify(JSON.parse(initial), null, 2))).response.status).toBe(200);
    expect((await stored(attachment.id)).rows).toEqual([]);
  });

  it('writes an empty description as one empty paragraph, in one block group (4)', async () => {
    const { attachment } = await arrange(description(block('a', 'original'), block('b', 'more')));
    expect((await put(attachment.id, '')).response.status).toBe(200);

    const after = await stored(attachment.id);
    expect(after.rows).toHaveLength(1);
    expect(blockGroups(after.state!)).toBe(1);
    expect(JSON.parse(stateToBlocksJson(after.state!))).toMatchObject([{ type: 'paragraph', content: [] }]);
  });

  it('must not take a description the editor schema cannot hold where a document exists: 400, and nothing is written (5, 8, D9)', async () => {
    const initial = description(block('a', 'original'));
    const undrawable = description({ id: 'x', type: 'no-such-block', props: {}, content: [], children: [] });
    const { attachment } = await arrange(initial);

    await expectRefusal(await put(attachment.id, undrawable), 400, 'invalid_request');
    expect((await attachment.read())?.description).toBe(initial);
    expect((await stored(attachment.id)).rows).toEqual([]);
    await barrier();
    expect(heardFor(attachment.id)).toEqual([]);

    // With no document, the description is the row's alone, as before.
    const { attachment: plain } = await arrange(initial, { seeded: false });
    expect((await put(plain.id, undrawable)).response.status).toBe(200);
    expect((await plain.read())?.description).toBe(undrawable);
  });

  it('overwrites an earlier edit where the write differs, and keeps an edit committed after its read (6)', async () => {
    const two = [block('one', 'Status: draft'), block('two', 'Could you have a look?')];
    const { attachment, scope, generation, seed } = await arrange(description(...two));

    // A client edit the relay logged before the write, in the block the write changes.
    const reviewed = description(block('one', 'Status: review'), two[1]);
    const earlier = descriptionToUpdate(seed, reviewed)!;
    await adminDb.insert(yjsUpdatesTable).values({ ...scope, userId: tenant.user.id, payload: Buffer.from(earlier) });
    // A client edit in the other block, which the relay appends while the write runs and commits after its read.
    const later = descriptionToUpdate(
      mergeState(seed, [earlier]),
      description(block('one', 'Status: review'), block('two', 'Could you have a look? Again')),
    )!;
    const append = await holdAppend(scope, later, generation);

    const { response } = await put(attachment.id, description(block('one', 'Status: done'), two[1]));
    expect(response.status).toBe(200);
    append.release();
    expect((await append.done).status).toBe('appended');

    const after = await stored(attachment.id);
    expect(after.rows.map((row) => row.userId)).toEqual([tenant.user.id, tenant.user.id, null]);
    expect(texts(after.state)).toEqual(['Status: done', 'Could you have a look? Again']);
  });

  it('serializes concurrent writes on the entity row: the document reads as the last, in one block group (7)', async () => {
    const { attachment } = await arrange(description(block('one', 'Status: draft')));
    const holder = await holdAttachmentRow(attachment.id);
    const first = put(attachment.id, description(block('one', 'Status: review')));
    await lockWaiters(1);
    const second = put(attachment.id, description(block('one', 'Status: done')));
    await lockWaiters(2);
    holder.release();
    await holder.done;
    expect([(await first).response.status, (await second).response.status]).toEqual([200, 200]);

    const after = await stored(attachment.id);
    expect((await attachment.read())?.description).toContain('Status: done');
    expect(after.rows).toHaveLength(2);
    expect(texts(after.state)).toEqual(['Status: done']);
    expect(blockGroups(after.state!)).toBe(1);
  });

  it('must not record a write that left the description alone, though a materialization changed it after the write read the row', async () => {
    // A rename, and a write that changes nothing, as an unchanged name.
    for (const renamed of [true, false]) {
      const { attachment, scope, seed } = await arrange(description(block('one', 'Status: draft')));
      const [{ name }] = await adminDb.select({ name: attachmentsTable.name }).from(attachmentsTable).where(eq(attachmentsTable.id, attachment.id));
      // A client edit, which the relay's materialization merges.
      const typed = description(block('one', 'Status: typed'));
      const merged = descriptionToUpdate(seed, typed)!;
      await adminDb.insert(yjsUpdatesTable).values({ ...scope, userId: tenant.user.id, payload: Buffer.from(merged) });

      // The materialization queues on the row first; the write reads the row, with the old description, and queues next.
      const holder = await holdAttachmentRow(attachment.id);
      const materialized = materializeDescriptionOp({ ...scope, description: typed, editors: [tenant.user.id], serverRowIds: [] });
      await lockWaiters(1);
      const write = putName(attachment.id, renamed ? `${name} renamed` : name);
      await lockWaiters(2);
      // A client edit the materialization does not hold, logged before the write takes the row.
      const later = descriptionToUpdate(mergeState(seed, [merged]), description(block('one', 'Status: typed, and more')))!;
      await adminDb.insert(yjsUpdatesTable).values({ ...scope, userId: tenant.user.id, payload: Buffer.from(later) });
      holder.release();
      await holder.done;
      await materialized;
      expect((await write).response.status, String(renamed)).toBe(200);

      const after = await stored(attachment.id);
      expect((await attachment.read())?.description, String(renamed)).toContain('Status: typed');
      expect(
        after.rows.map((row) => row.userId),
        String(renamed),
      ).toEqual([tenant.user.id, tenant.user.id]);
      expect(texts(after.state), String(renamed)).toEqual(['Status: typed, and more']);
    }
  });

  it('records a server-clock write outside the relay, as an MCP tool makes it, like a REST write (11)', async () => {
    const { attachment } = await arrange(description(block('a', 'original')));
    // The MCP update tool builds its transaction on the server, so it takes the server clock; it is no materialization.
    await updateAttachmentOp(await toolContext(), attachment.id, {
      ops: { description: description(block('a', 'written by a tool')) },
      stx: mockStxFor(),
    });
    const after = await stored(attachment.id);
    expect(after.rows.map((row) => row.userId)).toEqual([null]);
    expect(texts(after.state)).toEqual(['written by a tool']);
  });

  it("records nothing for the relay's own write (10)", async () => {
    const { attachment, scope, generation } = await arrange(description(block('a', 'original')));
    await materializeDescriptionOp({
      ...scope,
      description: description(block('a', 'written by the relay')),
      editors: [tenant.user.id],
      serverRowIds: [],
    });
    expect((await attachment.read())?.description).toContain('written by the relay');
    expect(await stored(attachment.id)).toMatchObject({ generation, rows: [] });
  });

  it("must not take another row written inside a materialize window for the relay's: its outside write is recorded (12)", async () => {
    const relayed = await arrange(description(block('a', 'original')));
    const sibling = await arrange(description(block('a', 'sibling')));
    const context = await toolContext();
    // A materializer that writes a second row of its type, as an app's op moves a pin off a sibling.
    await yjsMaterializeWindow.run({ entityId: relayed.attachment.id, serverRowIds: [] }, async () => {
      await updateAttachmentOp(context, sibling.attachment.id, {
        ops: { description: description(block('a', 'sibling written')) },
        stx: mockStxFor(),
      });
      await updateAttachmentOp(context, relayed.attachment.id, { ops: { description: description(block('a', 'relayed')) }, stx: mockStxFor() });
    });
    const after = await stored(sibling.attachment.id);
    expect(after.rows.map((row) => row.userId)).toEqual([null]);
    expect(texts(after.state)).toEqual(['sibling written']);
    // Positive control: the window's own row records nothing.
    expect((await stored(relayed.attachment.id)).rows).toEqual([]);
  });

  it('retires the document of a deleted attachment, base and log, and announces it (9)', async () => {
    const { attachment } = await arrange(description(block('a', 'original')));
    expect((await put(attachment.id, description(block('a', 'logged')))).response.status).toBe(200);
    expect((await stored(attachment.id)).rows).toHaveLength(1);

    const { response } = await call(batchDeleteAttachments, {
      path: { organizationId: tenant.organization.id, tenantId: tenant.tenantId },
      body: { ids: [attachment.id], stx: { mutationId: generateId(), sourceId: 'yjs-outside-write' } },
      headers: { ...defaultHeaders, Cookie: tenant.sessionCookie },
    });
    expect(response.status).toBe(200);
    expect(await stored(attachment.id)).toEqual({ generation: null, rows: [], state: null });
    await barrier();
    expect(heardFor(attachment.id).at(-1)).toEqual({ tenantId: tenant.tenantId, entityType: 'attachment', entityId: attachment.id, retired: true });
  });
});
