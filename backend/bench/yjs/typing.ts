// review:flipvanhaaren status:reviewed (2026-12-13, d65fd7b3)

import { performance } from 'node:perf_hooks';
import process from 'node:process';
import pg from 'pg';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';
import * as Y from 'yjs';
import { yjsLogChannel } from '#/modules/yjs/helpers/yjs-log';
import { benchCookie } from '../bench-user';
import { dbUrl } from '../config';
import { isServiceHealthy } from '../preflight';
import { totalUsers } from '../seeds/ids';
import { createSyncClient, waitFor } from '../sync/client';
import { type BenchProduct, productTableName } from '../sync/product';
import { openYjsClient, type TypingRun, type YjsClient } from './client';
import { descriptionText, liveText, prepareParagraph, typedText } from './document';

interface TypingSettings {
  docs: number;
  typers: number;
  durationMs: number;
  keystrokeMs: readonly [min: number, max: number];
  sseViewers: number;
  staggerMs: number;
  settleMs: number;
}

const shortSettings = { docs: 2, typers: 2, durationMs: 5_000, sseViewers: 1, settleMs: 20_000 };

/** Every client and stream viewer is a bench user of its own, from this one on. */
const firstUser = 600;
const relayHealthUrl = `http://localhost:${appConfig.services.yjs.port}/health`;
const alphabet = 'abcdefghijklmnopqrstuvwxyz     ';

interface Typer {
  client: YjsClient;
  text: Y.XmlText;
  cursor: Y.RelativePosition;
  timer?: ReturnType<typeof setTimeout>;
}

/** One keystroke at the typer's cursor, which it also publishes in awareness like an editor does. */
function typeOnce(run: TypingRun, typer: Typer): void {
  const { doc, provider } = typer.client;
  const position = Y.createAbsolutePositionFromRelativePosition(typer.cursor, doc);
  const index = position && position.type === typer.text ? position.index : typer.text.length;
  run.sentAt.set(`${doc.clientID}:${Y.getState(doc.store, doc.clientID)}`, performance.now());
  typer.text.insert(index, alphabet[Math.floor(Math.random() * alphabet.length)]);
  typer.cursor = Y.createRelativePositionFromTypeIndex(typer.text, index + 1);
  const cursor = Y.relativePositionToJSON(typer.cursor);
  provider.awareness.setLocalStateField('cursor', { anchor: cursor, head: cursor });
  run.vu.counter('yjs.keystrokes');
}

/** Counts the relay's log notices and times a probe's notice, whose delivery queues behind them at commit. */
async function watchNotices(run: TypingRun): Promise<() => Promise<void>> {
  const listener = new pg.Client({ connectionString: dbUrl });
  const prober = new pg.Client({ connectionString: dbUrl });
  await Promise.all([listener.connect(), prober.connect()]);
  await listener.query(`LISTEN ${yjsLogChannel}`);
  listener.on('notification', ({ payload }) => {
    if (run.phase !== 'typing') return;
    if (!payload?.startsWith('{"probe"')) return run.vu.counter('yjs.notifications');
    run.vu.histogram('yjs.notify_delay_ms', performance.now() - (JSON.parse(payload) as { probe: number }).probe);
  });

  // A tick skips while the last probe waits to commit (counted): the one connection never queues queries.
  let probing = false;
  const timer = setInterval(() => {
    if (run.phase !== 'typing') return;
    if (probing) return run.vu.counter('yjs.probes_skipped');
    probing = true;
    prober
      .query('SELECT pg_notify($1, $2)', [yjsLogChannel, JSON.stringify({ probe: performance.now() })])
      .catch(() => undefined)
      .finally(() => {
        probing = false;
      });
  }, 500);

  return async () => {
    clearInterval(timer);
    await Promise.all([listener.end(), prober.end()]);
  };
}

interface RowWrite {
  id: string;
  at: number;
}

/** Records the relay's writes of the entity rows while people type: a changed `updated_at` between polls is one. */
function watchRowWrites(run: TypingRun, pool: pg.Pool, ids: string[]): { writes: RowWrite[]; stop: () => Promise<void> } {
  const writes: RowWrite[] = [];
  const stamps = new Map<string, string>();
  const table = productTableName(run.product);
  let polling = true;
  const poller = (async () => {
    while (polling) {
      const { rows } = await pool
        .query<{ id: string; stamp: string }>(`SELECT id, updated_at::text AS stamp FROM "${table}" WHERE id = ANY($1)`, [ids])
        .catch(() => ({ rows: [] }));
      for (const { id, stamp } of rows) {
        const previous = stamps.get(id);
        stamps.set(id, stamp);
        if (previous === undefined || previous === stamp || run.phase !== 'typing') continue;
        writes.push({ id, at: performance.now() });
        run.vu.counter('yjs.materializations');
      }
      await sleep(1000);
    }
  })();
  return {
    writes,
    stop: () => {
      polling = false;
      return poller;
    },
  };
}

/** Seconds each entity row stayed behind its live document; `neverWritten` counts documents with no write while typing. */
function rowLag(writes: RowWrite[], starts: Map<string, number>, typingEnd: number) {
  const gaps: number[] = [];
  let neverWritten = 0;
  for (const [id, start] of starts) {
    // The write of the setup paragraph can come after typing started, before a late document's first keystroke.
    const times = writes.filter((write) => write.id === id && write.at >= start).map((write) => write.at);
    if (times.length === 0) neverWritten++;
    let previous = start;
    for (const at of [...times, typingEnd]) {
      gaps.push((at - previous) / 1000);
      previous = at;
    }
  }
  gaps.sort((a, b) => a - b);
  return { medianS: gaps[Math.floor(gaps.length / 2)] ?? 0, maxS: gaps.at(-1) ?? 0, neverWritten };
}

/** Documents whose entity row holds another text than the document's viewer sees. */
async function staleRows({ product }: TypingRun, pool: pg.Pool, viewers: YjsClient[]): Promise<number> {
  const { rows } = await pool.query<{ id: string; description: string | null }>(
    `SELECT id, description FROM "${productTableName(product)}" WHERE id = ANY($1)`,
    [viewers.map((viewer) => product.rowId(viewer.docIndex))],
  );
  const stored = new Map(rows.map((row) => [row.id, descriptionText(row.description)]));
  return viewers.filter((viewer) => stored.get(product.rowId(viewer.docIndex)) !== liveText(viewer.doc)).length;
}

const waited = (ms: number | null) => (ms === null ? 'never' : `${ms.toFixed(0)} ms`);

/**
 * People type together over the relay: `typers` clients and one viewer per document, beside users on the event stream.
 * Afterwards every edit must be saved, every client of a document equal, and every entity row equal to its document.
 */
export async function runYjsTyping(vu: TypingRun['vu'], product: BenchProduct, settings: TypingSettings): Promise<void> {
  const { docs, typers, durationMs, keystrokeMs, sseViewers, staggerMs, settleMs } = vu.short ? { ...settings, ...shortSettings } : settings;
  const editors = docs * (typers + 1);
  if (firstUser + editors + sseViewers > totalUsers)
    throw new Error(`yjs-typing needs ${editors + sseViewers} bench users from ${firstUser} on; ${totalUsers} exist`);
  if (!(await isServiceHealthy(relayHealthUrl))) throw new Error(`the Yjs relay is not reachable at ${relayHealthUrl}`);

  const run: TypingRun = { vu, product, phase: 'setup', sentAt: new Map(), failures: {} };
  const ids = Array.from({ length: docs }, (_, docIndex) => product.rowId(docIndex));
  const pool = new pg.Pool({ connectionString: dbUrl, max: 2 });
  const clients: YjsClient[] = [];
  const typing: Typer[] = [];
  const streams = Array.from({ length: sseViewers }, (_, i) =>
    createSyncClient({ client: vu.client(), cookie: benchCookie(firstUser + editors + i), product, mode: 'off', metrics: vu }),
  );
  const stopNotices = await watchNotices(run);
  const rowWrites = watchRowWrites(run, pool, ids);

  try {
    await Promise.all(streams.map((stream) => stream.connect()));
    // y-websocket adds an exit listener per provider.
    process.setMaxListeners(Math.max(process.getMaxListeners(), editors + 20));
    // Clients connect a few milliseconds apart, like people opening a document.
    for (let i = 0; i < editors; i++) {
      const role = i % (typers + 1) < typers ? 'typer' : 'viewer';
      clients.push(await openYjsClient(run, role, Math.floor(i / (typers + 1)), firstUser + i));
      await sleep(20);
    }
    await waitFor(() => clients.every((client) => client.provider.synced), 60_000);
    const byDoc = ids.map((_, docIndex) => clients.filter((client) => client.docIndex === docIndex));
    for (const [first] of byDoc) prepareParagraph(first.doc);
    const isReady = (client: YjsClient) => client.provider.synced && typedText(client.doc) !== null;
    await waitFor(() => clients.every(isReady), 15_000);
    vu.counter('yjs.clients_not_ready', clients.filter((client) => !isReady(client)).length);

    // A typer whose paragraph never arrived sits the run out, counted above.
    for (const client of clients) {
      const text = typedText(client.doc);
      if (client.role !== 'typer' || !text) continue;
      client.provider.awareness.setLocalStateField('user', { name: `bench ${client.doc.clientID}`, color: '#888888' });
      typing.push({ client, text, cursor: Y.createRelativePositionFromTypeIndex(text, Math.floor(Math.random() * (text.length + 1))) });
    }

    run.phase = 'typing';
    const typingStart = performance.now();
    const [minMs, maxMs] = keystrokeMs;
    const schedule = (typer: Typer, delayMs: number) => {
      typer.timer = setTimeout(() => {
        typeOnce(run, typer);
        schedule(typer, minMs + Math.random() * (maxMs - minMs));
      }, delayMs);
    };
    const startDelay = (docIndex: number) => (Math.min(staggerMs, durationMs / 4) * docIndex) / docs;
    for (const typer of typing) schedule(typer, startDelay(typer.client.docIndex) + Math.random() * maxMs);
    await sleep(durationMs);
    for (const typer of typing) clearTimeout(typer.timer);
    run.phase = 'settle';
    const typingEnd = performance.now();

    const unsaved = () => typing.reduce((sum, { client }) => sum + client.unsaved.length, 0);
    const diverged = () => byDoc.filter((peers) => peers.some((peer) => liveText(peer.doc) !== liveText(peers[0].doc))).length;
    const viewers = clients.filter((client) => client.role === 'viewer');
    const savedMs = await waitFor(() => unsaved() === 0, settleMs);
    const convergedMs = await waitFor(() => diverged() === 0, settleMs);
    const persistedMs = await waitFor(async () => (await staleRows(run, pool, viewers)) === 0, settleMs);
    vu.counter('yjs.unsaved_frames', unsaved());
    vu.counter('yjs.docs_diverged', diverged());
    vu.counter('yjs.docs_not_persisted', persistedMs === null ? await staleRows(run, pool, viewers) : 0);

    const starts = new Map(ids.map((id, docIndex) => [id, typingStart + startDelay(docIndex)]));
    const lag = rowLag(rowWrites.writes, starts, typingEnd);
    vu.log(`after typing: saved ${waited(savedMs)}, then converged ${waited(convergedMs)}, then in the entity rows ${waited(persistedMs)}`);
    vu.log(`entity rows behind: median ${lag.medianS.toFixed(1)} s, longest ${lag.maxS.toFixed(1)} s, ${lag.neverWritten} never written`);
    const failures = Object.entries(run.failures);
    if (failures.length > 0) vu.log(`closes and errors: ${failures.map(([name, n]) => `${name} ×${n}`).join(', ')}`);
    vu.attach('yjs-typing', { docs, typers, durationMs, sseViewers, savedMs, convergedMs, persistedMs, lag, failures: run.failures });
  } finally {
    for (const typer of typing) clearTimeout(typer.timer);
    for (const client of clients) client.stop();
    await Promise.all([...streams.map((stream) => stream.disconnect()), stopNotices(), rowWrites.stop()]);
    await pool.end();
  }
}
