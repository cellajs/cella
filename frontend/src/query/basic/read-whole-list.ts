import { ApiError, gatewayStatuses, isRateLimited } from '~/lib/api';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import type { PageRequest } from '~/query/basic/fetch-all-pages';
import { isNetworkError } from '~/query/offline/network-retry';
import type { QueryData } from '~/query/types';
import { waitFor } from '~/utils/wait-for';

/** A read whose last pass held fewer rows than `passTotal`: a pass the reader returns holds at least that many. */
class IncompleteReadError extends Error {
  /** What was read, such as an entity type. */
  list: string;

  constructor(list: string, read: number, total: number) {
    super(`Read ${read} of the ${total} rows ${list} lists`);
    this.name = 'IncompleteReadError';
    this.list = list;
  }
}

/** A read whose last pass held `passTotal` rows but had a page that lost its place in the list (`positionLost`). */
class ShiftedReadError extends Error {
  /** What was read, such as an entity type. */
  list: string;

  constructor(list: string, passes: number) {
    super(`${list} kept changing under its read: ${passes} passes over it each lost their place or fell short`);
    this.name = 'ShiftedReadError';
    this.list = list;
  }
}

/** Rows a page asks for: the backend reads at most 1000 per page, and a list caps it at its own largest page. */
const pageSize = 1000;

/** Full reads of a list at most: a pass that lost its place or fell short is read again. */
const listPasses = 4;

/** Pages one pass takes at most: writes that keep coming can keep its end ahead of it. */
const maxPages = 1000;

/** Failed tries of one request, by a rate limit, a gateway or the network, before the read fails. */
const maxFailures = 5;

/** The wait after a failure that names no `Retry-After`, in ms. */
const fallbackRetryMs = 5000;

const isTransient = (error: unknown) =>
  isRateLimited(error) || (error instanceof ApiError && gatewayStatuses.has(error.status)) || isNetworkError(error);

const abortable = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
};

/** A wait of `ms`, or a rejection with the signal's reason once it aborts. */
export const pause = (ms: number, signal?: AbortSignal) => abortable(ms > 0 ? waitFor(ms) : Promise.resolve(), signal);

const retryAfterMs = (error: unknown) => {
  const seconds = error instanceof ApiError ? Number(error.retryAfter) : Number.NaN;
  return Math.max(seconds > 0 ? seconds * 1000 : fallbackRetryMs, msUntilBudget('read', 0));
};

/** One request of a read, after the user's share of the read budget, again after a rate limit, a gateway error or a lost connection. */
export async function readRequest<T>(send: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let failures = 0; ; ) {
    await pause(msUntilBudget('read', userReadShare), signal);
    try {
      return await abortable(send(), signal);
    } catch (error) {
      if (signal?.aborted || !isTransient(error) || ++failures >= maxFailures) throw error;
      await pause(retryAfterMs(error), signal);
    }
  }
}

/** A list page, with the backend's `positionLost` on a page read by token that cannot show it starts where the one before it ended. */
type ListPage<T> = QueryData<T> & { positionLost?: true };

type FetchPage<T> = (page: PageRequest, signal?: AbortSignal) => Promise<ListPage<T>>;

/**
 * One pass over a list: its pages in order, each read once the one before is in, by the token that page names. A list
 * that names no token while its first page holds fewer rows than its total is read on by `skip` past the rows read so
 * far. The pass ends at a page that names no next page and is short, empty, or past the total.
 * @throws the signal's reason once it aborts; a request's error after its retries.
 */
async function* listPages<T>(fetchPage: FetchPage<T>, signal?: AbortSignal): AsyncGenerator<ListPage<T>> {
  let request: PageRequest = { maxPageSize: pageSize };
  let fullPage = 0;
  let read = 0;
  for (let pages = 0; ; pages++) {
    if (pages >= maxPages) throw new Error(`A list kept growing: its read found no end in ${maxPages} pages`);
    const page = await readRequest(() => fetchPage(request, signal), signal);
    yield page;
    read += page.results.length;
    if (pages === 0) fullPage = page.results.length;
    if (page.nextPageToken) {
      request = { maxPageSize: pageSize, pageToken: page.nextPageToken };
      continue;
    }
    if (page.results.length === 0 || page.results.length < fullPage || read >= page.totalSize) return;
    request = { maxPageSize: pageSize, skip: read };
  }
}

/** The rows a pass must hold: the smaller of its first and last page's totals, as rows created meanwhile may be missing and rows removed need not be held. */
const passTotal = (first: number, last: number) => Math.min(first, last);

const idOf = (row: unknown) => (typeof row === 'object' && row !== null && 'id' in row && typeof row.id === 'string' ? row.id : null);

export interface ReadWholeListOptions<T> {
  /** Names the list in the error a failed read throws. */
  list: string;
  signal?: AbortSignal;
  /** Picks the rows the read returns; a row left out still counts toward the list's total. Every row when absent. */
  keep?: (row: T) => boolean;
  /** Called after each page with the rows kept so far, never fewer than it reported before. */
  onProgress?: (rows: number) => void;
}

/**
 * The rows of a list by `listPages`: each row with a string `id` once and as last read, in the order first read (a row
 * that `keep` drops and then keeps again takes its later place), then each row without one as often as it came. A pass
 * is returned when no page of it carried `positionLost` and it holds at least `passTotal` rows; any other pass is read
 * again, up to `listPasses`. Paged by `readListPage` in an order no edit changes, such as creation time, a returned pass
 * lacks no row that was live throughout; in an order an edit changes, a row the edit moved behind the read can be
 * missing. A list whose pages never carry `positionLost`, as one read by `skip` or an endpoint that pages without
 * `readListPage`, is judged by its count alone: a pass whose pages a shift moved past live rows still meets it when the
 * rows that left were read before they left.
 * @throws IncompleteReadError when the last pass holds fewer rows than `passTotal`; ShiftedReadError when it holds them
 * but lost its place; the signal's reason once it aborts.
 */
export async function readWholeList<T>(fetchPage: FetchPage<T>, { list, signal, keep, onProgress }: ReadWholeListOptions<T>): Promise<T[]> {
  let reported = 0;
  for (let pass = 1; ; pass++) {
    const ids = new Set<string>();
    const kept = new Map<string, T>();
    const unkeyed: T[] = [];
    let unkeyedRead = 0;
    let lost = false;
    let first: number | undefined;
    let last = 0;
    for await (const page of listPages(fetchPage, signal)) {
      for (const row of page.results) {
        const id = idOf(row);
        const wanted = !keep || keep(row);
        if (id === null) {
          unkeyedRead++;
          if (wanted) unkeyed.push(row);
        } else {
          ids.add(id);
          if (wanted) kept.set(id, row);
          else kept.delete(id);
        }
      }
      lost ||= page.positionLost === true;
      first ??= page.totalSize;
      last = page.totalSize;
      reported = Math.max(reported, kept.size + unkeyed.length);
      onProgress?.(reported);
    }
    const held = ids.size + unkeyedRead;
    const total = passTotal(first ?? 0, last);
    if (!lost && held >= total) return [...kept.values(), ...unkeyed];
    if (pass >= listPasses) {
      if (held < total) throw new IncompleteReadError(list, held, total);
      throw new ShiftedReadError(list, pass);
    }
  }
}
