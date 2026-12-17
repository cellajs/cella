// review:unreviewed

import { MutationObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '~/lib/api';
import { toaster } from '~/modules/common/toaster/toaster';
import { type QueuedUpdateItem, sendQueuedUpdates } from '~/query/writes/batched-update';
import type { UpdateVariables } from '~/query/writes/mutation-variables';

vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { info: vi.fn() } }));

interface Ops {
  name: string;
}
interface Row {
  id: string;
  name: string;
}

const update = (id: string, name: string): UpdateVariables<Ops> => ({
  tenantId: 'ten-1',
  organizationId: 'org-1',
  id,
  ops: { name },
  stx: { mutationId: `m-${name}`, sourceId: 'tab-1', fieldTimestamps: { name: '1710500000123:0000:abcde' } },
});

// The sender relies on a query-core scope keeping queued updates in issue order and showing them to `mutationFn`.
describe('sendQueuedUpdates', () => {
  it('sends the updates queued behind one as a batch, in scope order, and settles each with its own row', async () => {
    const client = new QueryClient();
    let releaseFirst = () => {};
    const single = vi.fn(async ({ id, ops }: UpdateVariables<Ops>): Promise<Row> => {
      await new Promise<void>((resolve) => (releaseFirst = resolve));
      return { id, name: ops.name };
    });
    const refused = new Set(['row-e']);
    // Answers the rows out of request order: each update must still settle with its own.
    const many = vi.fn(async ({ items }: { items: QueuedUpdateItem[] }) => ({
      results: items
        .filter(({ id }) => !refused.has(id))
        .map(({ id, ops }) => ({ id, name: String(ops.name) }))
        .reverse(),
      refusedIds: items.filter(({ id }) => refused.has(id)).map(({ id }) => id),
    }));

    const settled: { name: string; data?: Row; status?: number }[] = [];
    const issue = (variables: UpdateVariables<Ops>) =>
      new MutationObserver(client, {
        mutationKey: ['thing', 'update'],
        scope: { id: 'thing' },
        mutationFn: (vars: UpdateVariables<Ops>, context) => sendQueuedUpdates(vars, context, { single, many, batchable: () => true }),
        onSettled: (data, error) =>
          settled.push({ name: variables.ops.name, ...(data && { data }), ...(error instanceof ApiError && { status: error.status }) }),
      })
        .mutate(variables)
        .catch(() => {});

    // The rest wait behind the first while it is under way, and a second edit of row b starts a run of its own.
    const first = issue(update('row-a', 'A'));
    await vi.waitFor(() => expect(single).toHaveBeenCalledOnce());
    const rest = [update('row-b', 'B'), update('row-c', 'C'), update('row-b', 'D'), update('row-e', 'E')].map(issue);
    releaseFirst();
    await Promise.all([first, ...rest]);

    expect(many.mock.calls.map(([{ items }]) => items.map(({ id, ops }) => `${id}:${ops.name}`))).toEqual([
      ['row-b:B', 'row-c:C'],
      ['row-b:D', 'row-e:E'],
    ]);
    expect(settled).toEqual([
      { name: 'A', data: { id: 'row-a', name: 'A' } },
      { name: 'B', data: { id: 'row-b', name: 'B' } },
      { name: 'C', data: { id: 'row-c', name: 'C' } },
      { name: 'D', data: { id: 'row-b', name: 'D' } },
      { name: 'E', status: 403 },
    ]);
  });
});

interface FoldOps {
  name?: string;
  note?: string;
  labels?: { add: string[]; remove: string[] };
}
type FoldRow = { id: string } & Record<string, unknown>;

/** An update that paused offline: the client flags it `replayed`, and its HLC timestamps decide each field on the server. */
const replay = (id: string, ops: FoldOps, millis: number): UpdateVariables<FoldOps> => ({
  tenantId: 'ten-1',
  organizationId: 'org-1',
  id,
  ops,
  stx: {
    mutationId: `m-${millis}`,
    sourceId: 'tab-1',
    replayed: true,
    fieldTimestamps: Object.fromEntries(Object.keys(ops).flatMap((key) => (key === 'labels' ? [] : [[key, `${millis}:0000:abcde`]]))),
  },
});

/** Queues `updates` behind a first update held in flight, then lets the queue run; answers what each settled with. */
async function runQueue(
  updates: UpdateVariables<FoldOps>[],
  many: (run: { items: QueuedUpdateItem[] }) => Promise<{ results: FoldRow[]; refusedIds: string[] }>,
  singleAnswer: (variables: UpdateVariables<FoldOps>) => FoldRow = ({ id, ops }) => ({ id, ...ops }),
) {
  const client = new QueryClient();
  let releaseFirst = () => {};
  const sent: UpdateVariables<FoldOps>[] = [];
  const single = vi.fn(async (variables: UpdateVariables<FoldOps>): Promise<FoldRow> => {
    if (variables.id === 'row-first') await new Promise<void>((resolve) => (releaseFirst = resolve));
    else sent.push(variables);
    return singleAnswer(variables);
  });
  const settled: { mutationId: string; data?: FoldRow; status?: number }[] = [];
  const issue = (variables: UpdateVariables<FoldOps>) =>
    new MutationObserver(client, {
      mutationKey: ['thing', 'update'],
      scope: { id: 'thing' },
      mutationFn: (vars: UpdateVariables<FoldOps>, context) =>
        sendQueuedUpdates(vars, context, { single, many, batchable: (ops) => !('note' in ops) }),
      onSettled: (data, error) =>
        settled.push({ mutationId: variables.stx.mutationId, ...(data && { data }), ...(error instanceof ApiError && { status: error.status }) }),
    })
      .mutate(variables)
      .catch(() => {});

  const first = issue(replay('row-first', { name: 'first' }, 1));
  await vi.waitFor(() => expect(single).toHaveBeenCalledOnce());
  const rest = updates.map(issue);
  releaseFirst();
  await Promise.all([first, ...rest]);
  return { sent, settled: settled.slice(1) };
}

describe('sendQueuedUpdates, a row edited more than once while offline', () => {
  it('folds the edits of each row into one item, every field under the HLC timestamp of the edit that wrote it last', async () => {
    const many = vi.fn(async ({ items }: { items: QueuedUpdateItem[] }) => ({
      results: items.map(({ id, ops }) => ({ id, ...ops })),
      refusedIds: [],
    }));
    const { sent, settled } = await runQueue(
      [
        replay('row-a', { name: 'A1', labels: { add: ['x', 'y'], remove: [] } }, 10),
        replay('row-b', { name: 'B1' }, 11),
        replay('row-a', { name: 'A2', labels: { add: [], remove: ['x'] } }, 12),
      ],
      many,
    );

    expect(sent).toEqual([]);
    expect(many.mock.calls.map(([{ items }]) => items)).toEqual([
      [
        {
          id: 'row-a',
          ops: { name: 'A2', labels: { add: ['y'], remove: ['x'] } },
          stx: { mutationId: 'm-12', sourceId: 'tab-1', replayed: true, fieldTimestamps: { name: '12:0000:abcde' } },
        },
        { id: 'row-b', ops: { name: 'B1' }, stx: expect.objectContaining({ mutationId: 'm-11' }) },
      ],
    ]);
    // Each edit settles with the row its request stored.
    const stored = { id: 'row-a', name: 'A2', labels: { add: ['y'], remove: ['x'] } };
    expect(settled).toEqual([
      { mutationId: 'm-10', data: stored },
      { mutationId: 'm-11', data: { id: 'row-b', name: 'B1' } },
      { mutationId: 'm-12', data: stored },
    ]);
  });

  it('sends the folded edits of one row as a single update, a field no batch takes included', async () => {
    const many = vi.fn(async () => ({ results: [], refusedIds: [] }));
    const { sent, settled } = await runQueue(
      [replay('row-a', { note: 'N1' }, 10), replay('row-a', { name: 'A2' }, 11), replay('row-b', { name: 'B1' }, 12)],
      many,
    );

    expect(many).not.toHaveBeenCalled();
    expect(sent.map(({ id, ops, stx }) => ({ id, ops, timestamps: stx.fieldTimestamps }))).toEqual([
      { id: 'row-a', ops: { note: 'N1', name: 'A2' }, timestamps: { note: '10:0000:abcde', name: '11:0000:abcde' } },
      { id: 'row-b', ops: { name: 'B1' }, timestamps: { name: '12:0000:abcde' } },
    ]);
    expect(settled.map(({ mutationId, data }) => [mutationId, data?.id])).toEqual([
      ['m-10', 'row-a'],
      ['m-11', 'row-a'],
      ['m-12', 'row-b'],
    ]);
  });

  it('sends each edit on its own after the server refuses the folded request, so one invalid edit fails alone', async () => {
    const many = vi.fn(async () => ({ results: [], refusedIds: [] }));
    const invalid = new ApiError({ status: 422, type: 'invalid_request' });
    const { sent, settled } = await runQueue([replay('row-a', { name: 'A1' }, 10), replay('row-a', { name: '' }, 11)], many, (variables) => {
      if (variables.ops.name !== 'A1') throw invalid;
      return { id: variables.id, ...variables.ops };
    });

    expect(sent.map(({ ops }) => ops.name)).toEqual(['', 'A1', '']);
    expect(settled).toEqual([
      { mutationId: 'm-10', data: { id: 'row-a', name: 'A1' } },
      { mutationId: 'm-11', status: 422 },
    ]);
  });

  it('reports an edit another writer replaced, also when a later edit of the same field is refused', async () => {
    const many = vi.fn(async () => ({ results: [], refusedIds: [] }));
    const stx = { mutationId: 'm-remote', sourceId: 'tab-2', fieldTimestamps: { name: '99:0000:other' } };
    const { settled } = await runQueue([replay('row-a', { name: 'A1' }, 10), replay('row-a', { name: '' }, 11)], many, ({ id, ops }) => {
      if (ops.name === '') throw new ApiError({ status: 422, type: 'invalid_request' });
      return id === 'row-a' ? { id, name: 'Remote', stx } : { id, ...ops };
    });

    expect(settled.map(({ data, status }) => data?.name ?? status)).toEqual(['Remote', 422]);
    expect(toaster.info).toHaveBeenCalledOnce();
  });

  it('retries a folded request the rate limiter refused as one request', async () => {
    const many = vi.fn(async () => ({ results: [], refusedIds: [] }));
    let refusals = 1;
    const client = new QueryClient({ defaultOptions: { mutations: { retry: 1, retryDelay: 0 } } });
    const single = vi.fn(async ({ id, ops }: UpdateVariables<FoldOps>): Promise<FoldRow> => {
      if (refusals-- > 0) throw new ApiError({ status: 429, type: 'too_many_requests' });
      return { id, ...ops };
    });
    const issue = (variables: UpdateVariables<FoldOps>) =>
      new MutationObserver(client, {
        mutationKey: ['thing', 'update'],
        scope: { id: 'thing' },
        mutationFn: (vars: UpdateVariables<FoldOps>, context) => sendQueuedUpdates(vars, context, { single, many, batchable: () => true }),
      }).mutate(variables);

    const results = await Promise.all([replay('row-a', { name: 'A1' }, 10), replay('row-a', { name: 'A2' }, 11)].map(issue));

    expect(single.mock.calls.map(([{ ops }]) => ops.name)).toEqual(['A2', 'A2']);
    expect(results).toEqual([
      { id: 'row-a', name: 'A2' },
      { id: 'row-a', name: 'A2' },
    ]);
  });
});
