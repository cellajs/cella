// review:unreviewed

import * as decoding from 'lib0/decoding';
import pg from 'pg';
import { appConfig, type YjsDocRef } from 'shared';
import { parseBlocks } from 'shared/documents/text-from-block';
import { testDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket as WsWebSocket } from 'ws';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { createSignedToken, startRelayServer, until } from '../helpers';
import { appendOutsideWrite, cleanupSeed, outsideUpdate, pushOverHttp, seedOrg, storedState } from './seed';

// The real relay over real sockets and the real database (`yjs_role`); its backend round trips are stubbed.
vi.mock('../../constants', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../constants')>();
  return { ...original, resourceLimits: { ...original.resourceLimits, session: { activeStampMs: 100, finishDelayMs: 500 } } };
});
vi.mock('../../data/permissions', () => ({ authorizeDocument: vi.fn(async (_userId: string, requested: YjsDocRef) => ({ doc: requested })) }));
vi.mock('../../server/rate-limiter', () => ({ checkConnectionRate: vi.fn(async () => true) }));
const materialized: { entityId: string; editedBy: string; description: string }[] = [];
vi.mock('../../collab/materialize', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../collab/materialize')>();
  return {
    ...actual,
    postMaterialize: vi.fn(async (doc: YjsDocRef, editors: string[], description: string) => {
      materialized.push({ entityId: doc.entityId, editedBy: editors[0], description });
      return 'ok';
    }),
  };
});
const paragraph = (text: string) =>
  JSON.stringify([
    {
      id: 'b1',
      type: 'paragraph',
      props: { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' },
      content: [{ type: 'text', text, styles: {} }],
      children: [],
    },
  ]);
const seedDescription = paragraph(' could you have a look?');
/** The stored description the relay builds the document seed from; a test rewrites it as an outside write would. */
let description = seedDescription;
vi.mock('#/modules/yjs/yjs-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/modules/yjs/yjs-queries')>()),
  findEntityDescription: vi.fn(async () => ({ description })),
}));

const { runCompaction } = await import('../../collab/relay');
const { startOrphanedLogsTimer } = await import('../../collab/sweep');
const { getCollab } = await import('../../collab/sessions');
const { findDocument } = await import('../../data/storage');
const { stateToBlocksJson } = await import('#/modules/yjs/helpers/description-update');
const { buildYjsSeed } = await import('shared/documents/yjs-seed');
const seedState = (description: string | null) =>
  buildYjsSeed({ entityType: 'attachment', entityId: '00000000-0000-7000-8000-000000005eed' }, description).state;

const baseOf = async (doc: YjsDocRef) => (await findDocument(doc))!.base;
const readLog = async (doc: YjsDocRef) => (await findDocument(doc))?.rows ?? [];

const tenantId = 'yjs-e2e-tenant';
const organizationId = '00000000-0000-4000-a000-000000000031';
const userId = '00000000-0000-4000-a000-0000000000e2';
const entityType = appConfig.productEntityTypes[0];
const ids = {
  burst: '40000000-0000-4000-a000-000000000001',
  pull: '40000000-0000-4000-a000-000000000002',
  idle: '40000000-0000-4000-a000-000000000003',
  orphan: '40000000-0000-4000-a000-000000000004',
  survivor: '40000000-0000-4000-a000-000000000005',
  outside: '40000000-0000-4000-a000-000000000006',
  late: '40000000-0000-4000-a000-000000000007',
  pushed: '40000000-0000-4000-a000-000000000008',
  posted: '40000000-0000-4000-a000-000000000009',
  stamped: '40000000-0000-4000-a000-00000000000a',
};
/** Another user's client, which reaches the API but not the relay. */
const pusherId = '00000000-0000-4000-a000-0000000000e3';

function ctx(entityId: string): YjsDocRef {
  return { entityType, entityId, tenantId, organizationId };
}

/** Block 0's text runs joined untrimmed: an edit's leading space stays in the assertion. */
function textOf(state: Uint8Array): string {
  const content = parseBlocks(stateToBlocksJson(state))?.[0].content;
  return Array.isArray(content) ? content.map(({ text }) => (typeof text === 'string' ? text : '')).join('') : '';
}

let admin: pg.Client;
const relay = await startRelayServer();

beforeAll(async () => {
  admin = new pg.Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  await seedOrg(admin, tenantId, organizationId, 'yjs-e2e-org');
});

afterAll(async () => {
  await relay.close(Object.values(ids).map(ctx));
  await cleanupSeed(admin, { tenantIds: [tenantId] });
  await admin.end();
});

/** A synced client that, like the app's, leaves a document of another seed id without merging or uploading. */
async function connectClient(entityId: string, doc = new Y.Doc()) {
  const token = createSignedToken({ userId, entityType, entityId, tenantId, organizationId });
  const provider = new WebsocketProvider(relay.baseUrl, entityId, doc, {
    params: { token, entityType, tenantId },
    WebSocketPolyfill: WsWebSocket as never,
    disableBc: true,
  });
  const seedIds: string[] = [];
  const closes: number[] = [];
  provider.messageHandlers[4] = (_encoder, decoder) => {
    const seedId = decoding.readVarString(decoder);
    seedIds.push(seedId);
    if (seedIds[0] !== seedId) provider.destroy();
  };
  provider.on('connection-close', (event) => {
    if (event) closes.push(event.code);
  });
  await synced(provider);
  return { doc, provider, seedIds, closes };
}

function synced(provider: WebsocketProvider) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('sync timeout')), 5000);
    provider.once('sync', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

function firstText(doc: Y.Doc): Y.XmlText {
  const find = (node: Y.XmlFragment | Y.XmlElement | Y.XmlText): Y.XmlText | null => {
    if (node instanceof Y.XmlText) return node;
    for (const child of node.toArray()) {
      const found = find(child as Y.XmlElement | Y.XmlText);
      if (found) return found;
    }
    return null;
  };
  const text = find(doc.getXmlFragment('document-store'));
  if (!text) throw new Error('no text node in the document built from the document seed');
  return text;
}

/** A second relay, like a start-first rollout's: its own sessions and pool on the same database. */
async function startNextGeneration() {
  vi.resetModules();
  const { materializeOrphanedLogs } = await import('../../collab/sweep');
  const { closeDb } = await import('../../data/db');
  return { materializeOrphanedLogs, closeDb };
}

/** A session a crashed relay left behind: a base from the document seed and one unsaved edit, both a day old. */
async function seedOrphan(entityId: string, edit: string) {
  const base = seedState(seedDescription);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, base);
  const before = Y.encodeStateVector(doc);
  firstText(doc).insert(0, edit);
  await admin.query(
    `INSERT INTO yjs_documents (entity_type, entity_id, tenant_id, organization_id, state, updated_at)
     VALUES ($1, $2, $3, $4, $5, now() - interval '1 day')`,
    [entityType, entityId, tenantId, organizationId, Buffer.from(base)],
  );
  await admin.query(
    `INSERT INTO yjs_updates (entity_type, entity_id, tenant_id, organization_id, user_id, payload, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() - interval '1 day')`,
    [entityType, entityId, tenantId, organizationId, userId, Buffer.from(Y.encodeStateAsUpdate(doc, before))],
  );
}

/** A document whose document seed was stored a day ago, with nothing logged since and no session on any relay. */
async function seedAtRest(entityId: string): Promise<string> {
  const { rows } = await admin.query<{ seed_id: string }>(
    `INSERT INTO yjs_documents (entity_type, entity_id, tenant_id, organization_id, state, updated_at)
     VALUES ($1, $2, $3, $4, $5, now() - interval '1 day') RETURNING seed_id`,
    [entityType, entityId, tenantId, organizationId, Buffer.from(seedState(seedDescription))],
  );
  return rows[0].seed_id;
}

const sessionRows = async (entityId: string) => (await admin.query('SELECT 1 FROM yjs_documents WHERE entity_id = $1', [entityId])).rowCount;

/** Top-level block groups in the editor's fragment: two when two histories were merged. */
const blockGroups = (doc: Y.Doc) => doc.getXmlFragment('document-store').length;

// No log listener runs here: an outside write reaches a session at its active stamp (outside-write.test.ts listens).
describe('relay end to end', () => {
  it('a burst of keystrokes right after sync all persist and materialize (the lost-first-update regression)', async () => {
    const { doc, provider } = await connectClient(ids.burst);
    const text = firstText(doc);
    expect(text.toString()).toBe(' could you have a look?');

    // Keystrokes that beat the reply to Step1 are logged with that reply: wait on the stored text, not a row count.
    for (const ch of ['c', 'b', 'a']) doc.transact(() => text.insert(0, ch));
    await until(async () => textOf((await storedState(ctx(ids.burst)))!) === 'abc could you have a look?');
    provider.destroy();
    doc.destroy();

    const collab = getCollab(ctx(ids.burst))!;
    expect(await runCompaction(collab)).toBe('ok');

    expect(textOf(await baseOf(ctx(ids.burst)))).toBe('abc could you have a look?');
    expect(await readLog(ctx(ids.burst))).toEqual([]);
    expect(materialized.at(-1)?.editedBy).toBe(userId);
    expect(materialized.at(-1)?.description).toContain('abc could you have a look?');
  });

  it("must not save an idle open session's log via the startup sweep of another relay", async () => {
    const { doc, provider } = await connectClient(ids.idle);
    const text = firstText(doc);
    text.insert(text.length, '!');
    await until(async () => (await readLog(ctx(ids.idle))).length >= 1);
    // The open session's own compaction would fold the log too and prove nothing about the sweep: cancel it.
    const idleCollab = getCollab(ctx(ids.idle))!;
    clearTimeout(idleCollab.compactTimer);
    idleCollab.compactTimer = undefined;
    idleCollab.compactDueAt = undefined;
    // The row and its log now look a day stale; the open session still stamps its row.
    await admin.query("UPDATE yjs_documents SET updated_at = now() - interval '1 day' WHERE entity_id = $1", [ids.idle]);
    await admin.query("UPDATE yjs_updates SET created_at = now() - interval '1 day' WHERE entity_id = $1", [ids.idle]);
    await seedOrphan(ids.orphan, 'orphaned');
    // The open session's next stamp, every `session.activeStampMs`, makes the row fresh again; the sweep runs after it.
    await until(async () => {
      const { rows } = await admin.query<{ fresh: boolean }>(
        "SELECT updated_at > now() - interval '1 minute' AS fresh FROM yjs_documents WHERE entity_id = $1",
        [ids.idle],
      );
      return rows[0]?.fresh === true;
    });

    const next = await startNextGeneration();
    try {
      await next.materializeOrphanedLogs();
    } finally {
      await next.closeDb();
    }

    expect(await sessionRows(ids.idle)).toBe(1);
    expect(await readLog(ctx(ids.idle))).toHaveLength(1);
    expect(await runCompaction(getCollab(ctx(ids.idle))!)).toBe('ok');
    expect(textOf(await baseOf(ctx(ids.idle)))).toBe(' could you have a look?!');
    const written = materialized.filter((entry) => entry.entityId === ids.idle).at(-1);
    expect(written?.description).toContain(' could you have a look?!');
    provider.destroy();
    doc.destroy();

    // Positive control: the orphan next to it, which no relay holds, is saved; its log goes and its row stays.
    expect(materialized.find((entry) => entry.entityId === ids.orphan)?.description).toContain('orphaned could you have a look?');
    expect(await readLog(ctx(ids.orphan))).toEqual([]);
    expect(await sessionRows(ids.orphan)).toBe(1);
  });

  it("must not hide a surviving client document's edits after cleanup: it reconnects into the same history", async () => {
    const { doc, provider } = await connectClient(ids.survivor);
    const text = firstText(doc);
    text.insert(text.length, ' typed');
    await until(async () => (await readLog(ctx(ids.survivor))).length >= 1);

    // The socket closes, e.g. on token expiry, while the editor stays open: the session's cleanup writes the log.
    provider.disconnect();
    await until(async () => getCollab(ctx(ids.survivor)) === undefined);
    expect(await sessionRows(ids.survivor)).toBe(1);
    expect(materialized.filter((entry) => entry.entityId === ids.survivor).at(-1)?.description).toContain(' could you have a look? typed');

    text.insert(text.length, ' offline');
    provider.connect();
    await synced(provider);

    expect(blockGroups(doc)).toBe(1);
    expect(textOf(Y.encodeStateAsUpdate(doc))).toBe(' could you have a look? typed offline');
    await until(async () => (await readLog(ctx(ids.survivor))).length >= 1);
    expect(await runCompaction(getCollab(ctx(ids.survivor))!)).toBe('ok');
    expect(materialized.filter((entry) => entry.entityId === ids.survivor).at(-1)?.description).toContain(' could you have a look? typed offline');
    provider.destroy();
    doc.destroy();
  });

  it('an outside write logged without a notice reaches a connected client at the active stamp, in the same session and seed id', async () => {
    const { doc, provider, seedIds, closes } = await connectClient(ids.outside);
    const text = firstText(doc);
    // Read before the client's edit is logged, like a write whose handler runs while someone types.
    const read = (await findDocument(ctx(ids.outside)))!;
    text.insert(text.length, ' again');
    await until(async () => (await readLog(ctx(ids.outside))).length >= 1);

    // The write keeps the block and changes its start: the edit typed at its end concurrently survives.
    const appended = await appendOutsideWrite(ctx(ids.outside), outsideUpdate(read, paragraph('So, could you have a look?')), read.seedId, false);
    expect(appended.status).toBe('appended');

    await until(() => text.toString() === 'So, could you have a look? again');
    expect(closes).toEqual([]);
    expect(seedIds).toHaveLength(1);
    expect(blockGroups(doc)).toBe(1);
    expect(provider.wsconnected).toBe(true);

    // A mixed window is credited to the client, and the stored document holds both edits.
    expect(await runCompaction(getCollab(ctx(ids.outside))!)).toBe('ok');
    expect(textOf(await baseOf(ctx(ids.outside)))).toBe('So, could you have a look? again');
    expect(materialized.filter((entry) => entry.entityId === ids.outside).at(-1)?.editedBy).toBe(userId);
    provider.destroy();
    doc.destroy();
  });

  it('a push over HTTP logged without its notice reaches a connected client at the active stamp, and its compaction credits the pusher', async () => {
    const { doc, provider, seedIds, closes } = await connectClient(ids.pushed);
    const read = (await findDocument(ctx(ids.pushed)))!;

    // The API stopped between the push's commit and its notice.
    const pushed = await pushOverHttp(ctx(ids.pushed), outsideUpdate(read, paragraph('Pushed: could you have a look?')), read.seedId, pusherId, {
      notice: false,
    });
    expect(pushed.status).toBe('appended');

    await until(() => firstText(doc).toString() === 'Pushed: could you have a look?');
    expect(closes).toEqual([]);
    expect(seedIds).toHaveLength(1);
    expect(blockGroups(doc)).toBe(1);

    expect(await runCompaction(getCollab(ctx(ids.pushed))!)).toBe('ok');
    expect(textOf(await baseOf(ctx(ids.pushed)))).toBe('Pushed: could you have a look?');
    expect(materialized.filter((entry) => entry.entityId === ids.pushed).at(-1)?.editedBy).toBe(pusherId);
    provider.destroy();
    doc.destroy();
  });

  // A run lists every tenant of the shared test database, so a run takes as long as that database is large.
  it('the periodic sweep writes what was posted over HTTP while the relay stays up, and skips a document a session stamps (D15)', {
    timeout: 60_000,
  }, async () => {
    // The stamped document is pushed first: at every sweep run its log is as old as the other's.
    for (const entityId of [ids.stamped, ids.posted]) {
      const seedId = await seedAtRest(entityId);
      const read = (await findDocument(ctx(entityId)))!;
      const pushed = await pushOverHttp(ctx(entityId), outsideUpdate(read, paragraph(`Posted to ${entityId}`)), seedId, pusherId);
      expect(pushed.status).toBe('appended');
    }
    // A stamp an hour ahead stands for a stamping session, with no timer racing the sweep's grace on a loaded machine.
    const stampAt = (interval: string) =>
      admin.query(`UPDATE yjs_documents SET updated_at = now() + interval '${interval}' WHERE entity_id = $1`, [ids.stamped]);
    await stampAt('1 hour');
    const stop = startOrphanedLogsTimer();
    try {
      // Once the push is older than the grace (500 ms here), a run writes it, credited to the pusher.
      await until(async () => (await readLog(ctx(ids.posted))).length === 0, 25_000);
      expect(textOf(await baseOf(ctx(ids.posted)))).toBe(`Posted to ${ids.posted}`);
      expect(materialized.filter((entry) => entry.entityId === ids.posted).at(-1)).toMatchObject({
        editedBy: pusherId,
        description: expect.stringContaining(`Posted to ${ids.posted}`),
      });
      expect(await sessionRows(ids.posted)).toBe(1);
      expect(getCollab(ctx(ids.posted))).toBeUndefined();

      // The sweep listed the stamped document too, with a log as old, and left the log to the session that holds it.
      expect(await readLog(ctx(ids.stamped))).toHaveLength(1);
      expect(materialized.some((entry) => entry.entityId === ids.stamped)).toBe(false);

      // Positive control: once its session ends and its stamp ages past the grace, a run writes it too.
      await stampAt('-1 day');
      await until(async () => (await readLog(ctx(ids.stamped))).length === 0, 25_000);
      expect(materialized.filter((entry) => entry.entityId === ids.stamped).at(-1)?.editedBy).toBe(pusherId);
    } finally {
      stop();
    }
  });

  it('must not log an update sent on a deleted document before its session ends: a restore reseeds without it', async () => {
    const { doc, provider, closes } = await connectClient(ids.late);

    // Retired as the backend's deletion retires it, without its notice, and typed into before the active stamp notices.
    description = paragraph('restored elsewhere');
    await admin.query('DELETE FROM yjs_documents WHERE entity_id = $1', [ids.late]);
    await admin.query('DELETE FROM yjs_updates WHERE entity_id = $1', [ids.late]);
    firstText(doc).insert(0, 'late ');

    await until(async () => closes.includes(1013));
    provider.destroy();
    doc.destroy();
    expect(await readLog(ctx(ids.late))).toEqual([]);

    const fresh = await connectClient(ids.late);
    expect(blockGroups(fresh.doc)).toBe(1);
    expect(textOf(Y.encodeStateAsUpdate(fresh.doc))).toBe('restored elsewhere');
    expect(await readLog(ctx(ids.late))).toEqual([]);
    fresh.provider.destroy();
    fresh.doc.destroy();
    description = seedDescription;
  });

  it('the relay pulls content a client already holds: an offline edit reaches the log on connect', async () => {
    // A client that edited before it could reach the relay: it holds structs the relay never saw.
    const offline = new Y.Doc();
    offline.getXmlFragment('document-store').insert(0, [new Y.XmlText('offline paragraph')]);

    const { doc, provider } = await connectClient(ids.pull, offline);
    await until(async () => (await readLog(ctx(ids.pull))).length >= 1);
    const rows = await readLog(ctx(ids.pull));
    expect(rows[0].userId).toBe(userId);
    const merged = Y.mergeUpdates([await baseOf(ctx(ids.pull)), ...rows.map((row) => row.payload)]);
    const verify = new Y.Doc();
    Y.applyUpdate(verify, merged);
    expect(verify.getXmlFragment('document-store').toString()).toContain('offline paragraph');
    expect(verify.getXmlFragment('document-store').toString()).toContain('could you have a look?');
    provider.destroy();
    doc.destroy();
  });
});
