// review:reviewed by:flipvanhaaren (2026-12-13, 04b03bf4)

import { performance } from 'node:perf_hooks';
import type { SseEvent, Vu } from '@cellajs/cli/bench';
import { jitterHash } from 'shared/sync/jitter-hash';
import { sleep } from 'shared/utils/sleep';
import { uuidv7 } from 'uuidv7';
import type { StreamCatchupResponse, StreamChange, StreamSignal } from '#/schemas/stream-schemas';
import { benchOrgId, benchOrgPath } from '../seeds/ids';
import type { BenchProduct } from './product';

/** The frontend's fallback jitter window (`fetch-prioritizer.ts`) and its background ceiling (`on-screen.ts`). */
const defaultJitterWindowMs = 15_000;
const spreadCeilingMs = 30_000;
/** The frontend's `paceShare`: after a read the lane waits about this part of the frame's jitter window. */
const paceShare = 0.1;
/** Rows per range fetch: the frontend's `rangeChunkSize`, also the list's page cap. */
const chunkSize = 1000;
/** A failed connect must not hang a scenario: a stream that sends no `offset` frame within this time counts as open. */
const openTimeoutMs = 10_000;

/** Metrics a sync client records: a scenario spreads them into its own `counters` and `histograms`. */
export const syncCounters = ['sse.changes', 'sync.range_fetches', 'sync.read_limited', 'sse.errors'] as const;
export const syncHistograms = ['sync.fetch_ms', 'sync.reaction_delay_ms'] as const;
type SyncMetrics = Pick<Vu<(typeof syncCounters)[number], (typeof syncHistograms)[number]>, 'counter' | 'histogram'>;

/** When an announced range is read: at once, at the frontend's spread moment (without its 2 s minimum), or never. */
type FetchMode = 'immediate' | 'spread' | 'off';

type Row = Record<string, unknown> & { id: string; seq?: number | null; deletedAt?: string | null };

export interface SyncClientOptions {
  /** A VU or one of its extra clients. */
  client: Pick<Vu, 'http' | 'sse'>;
  cookie: string;
  product: BenchProduct;
  mode: FetchMode;
  metrics: SyncMetrics;
  /** The organization the client tracks; the bench organization when unset. */
  organizationId?: string;
  organizationPath?: string;
  onChange?: (change: StreamChange, at: number) => void;
  /** A row the client read: `value` is its field, null when the row is deleted. */
  onRead?: (id: string, value: string | null, at: number) => void;
  onSignal?: (signal: StreamSignal, at: number) => void;
}

/** One catchup's result for the client's lane. */
export interface CatchupResult {
  status: 'ok' | 'denied' | 'failed';
  frontier: number | null;
  ms: number;
}

/**
 * Polls `done` every `intervalMs`, for control flow only: time an event where it happens.
 * @returns The wait in ms, or null at the timeout.
 */
export async function waitFor(done: () => boolean | Promise<boolean>, timeoutMs: number, intervalMs = 50): Promise<number | null> {
  const started = performance.now();
  while (!(await done())) {
    if (performance.now() - started > timeoutMs) return null;
    await sleep(intervalMs);
  }
  return performance.now() - started;
}

/** One person's frontend sync engine at the protocol level; its cursor never passes a range it has not read. */
export function createSyncClient(options: SyncClientOptions) {
  const { client, cookie, product, mode, metrics } = options;
  const organizationId = options.organizationId ?? benchOrgId;
  const listPath = product.listPath(options.organizationPath ?? benchOrgPath);
  const listName = `GET ${product.listPath('')}`;
  // Gives the client a spread moment of its own, as a browser tab has.
  const tabId = uuidv7();
  const headers = { cookie };

  const rows = new Map<string, string>();
  let cursor: number | null = null;
  let announced = 0;
  let generation: number | null = null;
  let lastMove: number | null = null;
  let jitterWindow: number | null = null;
  let lastRangeUrl: string | undefined;
  let reading = false;
  /** The lane's pace by the last frame's window, and the moment before which its next read waits. */
  let paceMs = 0;
  let nextReadAt = 0;
  let timer: NodeJS.Timeout | null = null;
  let stream: AbortController | null = null;
  let streamEnded: Promise<void> = Promise.resolve();

  const apply = (row: Row, at: number) => {
    if (row.deletedAt) rows.delete(row.id);
    else rows.set(row.id, String(row[product.field]));
    options.onRead?.(row.id, row.deletedAt ? null : String(row[product.field]), at);
  };

  /**
   * Reads the rows sequenced in `(afterSeq, untilSeq]`, a chunk at a time.
   * @returns true when read, false on a failure, or the milliseconds the server's read rate limit asks to wait.
   */
  async function readRange(afterSeq: number, untilSeq: number): Promise<boolean | number> {
    const started = performance.now();
    let from = afterSeq;
    try {
      while (from < untilSeq) {
        const url = `${listPath}?afterSeq=${from}&untilSeq=${untilSeq}&maxPageSize=${chunkSize}`;
        const res = await client.http.get(url, {
          headers,
          name: `${listName} (range)`,
        });
        if (res.ok) lastRangeUrl = url;
        // A spent read rate limit is backpressure, like in the frontend: wait the server's `Retry-After`, then read on.
        if (res.status === 429) {
          metrics.counter('sync.read_limited');
          return Number(res.headers['retry-after'] ?? 5) * 1000;
        }
        if (!res.ok) {
          metrics.counter('sse.errors');
          return false;
        }
        const { results } = res.json() as { results: Row[] };
        const at = performance.now();
        for (const row of results) apply(row, at);
        const newest = Math.max(from, ...results.map((row) => row.seq ?? from));
        if (results.length >= chunkSize && newest === from) {
          metrics.counter('sse.errors');
          return false;
        }
        from = results.length >= chunkSize ? newest : untilSeq;
      }
      metrics.counter('sync.range_fetches');
      metrics.histogram('sync.fetch_ms', performance.now() - started);
      return true;
    } catch {
      metrics.counter('sse.errors');
      return false;
    }
  }

  async function drain(): Promise<void> {
    timer = null;
    reading = true;
    while (cursor !== null && announced > cursor) {
      const paceLeft = nextReadAt - performance.now();
      if (paceLeft > 0) {
        timer = setTimeout(() => void drain(), paceLeft);
        break;
      }
      nextReadAt = performance.now() + paceMs * (0.5 + Math.random());
      const until = announced;
      const read = await readRange(cursor, until);
      if (typeof read === 'number' && stream) timer = setTimeout(() => void drain(), read);
      if (read !== true) break;
      cursor = Math.max(cursor, until);
    }
    reading = false;
  }

  /** Queues a read up to `seq` by the fetch mode, unless a read already queued or running covers `seq`. */
  function announce(seq: number, windowMs: number | null): void {
    announced = Math.max(announced, seq);
    const window = windowMs ?? defaultJitterWindowMs;
    paceMs = Math.min(window * paceShare, spreadCeilingMs);
    if (mode === 'off' || cursor === null || announced <= cursor || reading || timer) return;
    const delay =
      mode === 'immediate' || window <= 0 ? 0 : jitterHash(`${tabId}:${product.type}:${organizationId}`) % Math.min(window, spreadCeilingMs);
    metrics.histogram('sync.reaction_delay_ms', delay);
    if (delay === 0) void drain();
    else timer = setTimeout(() => void drain(), delay);
  }

  function onChange(change: StreamChange, at: number): void {
    if (change.productType !== product.type || change.organizationId !== organizationId) return;
    options.onChange?.(change, at);
    // A listed row without a `seq` has no row left to fetch. The bench causes no frame with neither rows nor a range.
    for (const { subjectId, seq } of change.rows ?? []) if (seq === null) rows.delete(subjectId);
    if (change.untilSeq === null) return;
    metrics.counter('sse.changes');
    announce(change.untilSeq, change.jitterWindow);
  }

  function onEvent({ event, data }: SseEvent, opened: () => void): void {
    const at = performance.now();
    try {
      if (event === 'offset' || event === 'ping') opened();
      else if (event === 'change') onChange(JSON.parse(data) as StreamChange, at);
      else if (event === 'signal') options.onSignal?.(JSON.parse(data) as StreamSignal, at);
    } catch {
      metrics.counter('sse.errors');
    }
  }

  /** Asks where the lane stands: the first response sets the cursor to the frontier, a later response queues the gap. */
  async function catchup(): Promise<CatchupResult> {
    const started = performance.now();
    try {
      const res = await client.http.post('/me/stream:catch-up', {
        json: { lanes: [{ organizationId, productType: product.type, cursor: cursor ?? 0 }] },
        headers,
        name: 'POST /me/stream:catch-up',
      });
      const ms = performance.now() - started;
      if (!res.ok) return { status: 'failed', frontier: null, ms };
      const body = res.json() as StreamCatchupResponse;
      const lane = body.lanes.at(0);
      // The response leaves out a lane the caller holds no read grant on.
      if (!lane) return { status: 'denied', frontier: null, ms };
      if (lane.frontier === undefined) return { status: 'ok', frontier: null, ms };
      const organization = body.organizations[organizationId];
      jitterWindow = organization?.jitterWindow ?? null;
      const known = generation;
      generation = organization?.generation ?? known;
      const changedGeneration = known !== null && generation !== known;
      // A range lists no row that moved out of reach: an unseen last move rereads the list.
      const moved = lane.lastMoveSeq !== undefined && lane.lastMoveSeq !== lastMove && cursor !== null;
      lastMove = lane.lastMoveSeq ?? lastMove;
      if (changedGeneration || moved) await readAll();
      if (cursor === null || changedGeneration) cursor = lane.frontier;
      announce(lane.frontier, jitterWindow);
      return { status: 'ok', frontier: lane.frontier, ms };
    } catch {
      metrics.counter('sse.errors');
      return { status: 'failed', frontier: null, ms: performance.now() - started };
    }
  }

  /** Opens the stream, then catches up; resolves on the catchup's response, with its gap possibly still unread. */
  async function connect(): Promise<CatchupResult> {
    const controller = new AbortController();
    stream = controller;
    let opened = () => {};
    const open = new Promise<void>((resolve) => {
      opened = resolve;
      setTimeout(resolve, openTimeoutMs).unref();
    });
    streamEnded = client
      .sse('/me/stream', (event) => onEvent(event, opened), { headers, signal: controller.signal, name: 'SSE /me/stream' })
      .then(
        (status) => {
          if (status !== 200 && !controller.signal.aborted) metrics.counter('sse.errors');
        },
        () => {
          if (!controller.signal.aborted) metrics.counter('sse.errors');
        },
      )
      .finally(opened);
    await open;
    return catchup();
  }

  /** Ends the stream; a queued read is dropped, or read now with `flush`, like a tab does when it hides. */
  async function disconnect({ flush = false } = {}): Promise<void> {
    stream?.abort();
    stream = null;
    await streamEnded;
    if (timer) clearTimeout(timer);
    timer = null;
    if (flush) await drain();
  }

  /** Reads the whole list like `readWholeList` does, page after page by token, and replaces the rows the client holds. */
  async function readAll(pageSize = chunkSize): Promise<{ pages: number; firstPageMs: number; totalMs: number }> {
    const started = performance.now();
    const read = async (query: Record<string, string>) => {
      const res = await client.http.get(`${listPath}?${new URLSearchParams({ maxPageSize: String(pageSize), ...query })}`, {
        headers,
        name: `${listName} (page)`,
      });
      if (!res.ok) throw new Error(`${listName} returned ${res.status}`);
      return res.json() as { results: Row[]; nextPageToken?: string; totalSize: number };
    };
    let last = await read({});
    const firstPageMs = performance.now() - started;
    const pages = [last];
    while (last.nextPageToken) {
      last = await read({ pageToken: last.nextPageToken });
      pages.push(last);
    }
    rows.clear();
    const at = performance.now();
    for (const page of pages) for (const row of page.results) apply(row, at);
    return { pages: pages.length, firstPageMs, totalMs: performance.now() - started };
  }

  return {
    rows,
    /** The sequence value up to which the client has read everything; null before its first catchup. */
    get cursor() {
      return cursor;
    },
    get busy() {
      return reading || timer !== null;
    },
    /** The URL of the last range fetch that succeeded. */
    get lastRangeUrl() {
      return lastRangeUrl;
    },
    connect,
    disconnect,
    catchup,
    readAll,
  };
}

export type SyncClient = ReturnType<typeof createSyncClient>;
