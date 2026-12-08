import { ApiError, gatewayStatuses, isRateLimited } from '~/lib/api';
import { msUntilBudget, userReadShare } from '~/lib/reported-budgets';
import type { PageRequest } from '~/query/basic/fetch-all-pages';
import { isNetworkError } from '~/query/offline/network-retry';
import type { QueryData } from '~/query/types';
import { abortable, pause } from '~/utils/wait-for';

/** The last pass held fewer rows than `passTotal`; a pass the reader returns holds at least that many. */
class IncompleteReadError extends Error {
  constructor(list: string, read: number, total: number) {
    super(`Read ${read} of the ${total} rows ${list} lists`);
    this.name = 'IncompleteReadError';
  }
}

/** The last pass held `passTotal` rows, but a page of it lost its place in the list (`positionLost`). */
class ShiftedReadError extends Error {
  constructor(list: string, passes: number) {
    super(`${list} kept changing under its read: ${passes} passes over it each lost their place or fell short`);
    this.name = 'ShiftedReadError';
  }
}

/** The backend reads at most 1000 rows per page; a list caps pages at its own largest page size. */
const pageSize = 1000;

/** Passes over one list at most: after a pass that lost its place or fell short, the list is read again. */
const listPasses = 4;

/** Pages per pass at most: a list that keeps growing can keep its end ahead of the read. */
const maxPages = 1000;

/** Transient failures of one request before the read fails. */
const maxFailures = 5;

/** The wait after a failure that names no `Retry-After`, in ms. */
const fallbackRetryMs = 5000;

const isTransient = (error: unknown) =>
  isRateLimited(error) || (error instanceof ApiError && gatewayStatuses.has(error.status)) || isNetworkError(error);

const retryAfterMs = (error: unknown) => {
  const seconds = error instanceof ApiError ? Number(error.retryAfter) : Number.NaN;
  return Math.max(seconds > 0 ? seconds * 1000 : fallbackRetryMs, msUntilBudget('read', 0));
};

/** Waits for the user's share of the read budget before each try, and retries a transient failure. */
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

/** The backend sets `positionLost` when a page read by token may not start where the previous page ended. */
type ListPage<T> = QueryData<T> & { positionLost?: true };

type FetchPage<T> = (page: PageRequest, signal?: AbortSignal) => Promise<ListPage<T>>;

/** One pass over a list: pages by the token each page names, or by `skip` for a list that names none. */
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

/** The smaller total: rows created during the pass may be missing, and rows removed during it need not be held. */
const passTotal = (first: number, last: number) => Math.min(first, last);

const idOf = (row: unknown) => (typeof row === 'object' && row !== null && 'id' in row && typeof row.id === 'string' ? row.id : null);

interface ReadWholeListOptions<T> {
  /** Names the list in the error a failed read throws. */
  list: string;
  signal?: AbortSignal;
  /** A rejected row still counts toward the list's total. */
  keep?: (row: T) => boolean;
  /** Called after each page with the number of rows kept so far, which never decreases. */
  onProgress?: (rows: number) => void;
}

/**
 * Every row, each `id` once; paged by `readListPage` in an order no edit changes, it misses no row live throughout.
 * @throws IncompleteReadError or ShiftedReadError when the last pass fails; the signal's reason once it aborts.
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
