// review status:unreviewed

import '~/query/tests/query-client-env';
import { describe, expect, it, vi } from 'vitest';

vi.mock('~/utils/wait-for', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/wait-for')>();
  return { ...actual, waitFor: () => Promise.resolve(), pause: (_ms: number, signal?: AbortSignal) => actual.pause(0, signal) };
});
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ state: { matches: [] } }) }));

type Row = { id: string; seq: number; deletedAt: string | null };
type Query = { afterSeq?: number; untilSeq?: number; afterId?: string; maxPageSize: number };

/** A row CDC has not stamped yet holds seq 0. */
const server = { rows: [] as Row[] };

// Serves range reads like the attachments route: a request that lost `afterId` on its way reads no unstamped row.
vi.mock('sdk', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listAttachments: async ({ query: { afterSeq = 0, untilSeq = 0, afterId, maxPageSize } }: { query: Query }) => {
      const results = server.rows
        .filter((row) => (row.seq > afterSeq || (row.seq === afterSeq && afterId !== undefined && row.id > afterId)) && row.seq <= untilSeq)
        .sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
        .slice(0, maxPageSize);
      return { results, totalSize: results.length };
    },
  };
});

const { readAllRows } = await import('~/modules/bundle/on-demand/read-all-rows');
await import('~/modules/attachment/query');

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const scope = { tenantId: 't', organizationId: 'o' };

describe('readAllRows of attachments', () => {
  it('reads the rows CDC has not stamped through the range fetch the attachment module registers', async () => {
    const unstamped = Array.from({ length: 1200 }, (_, n): Row => ({ id: id(n), seq: 0, deletedAt: null }));
    const stamped = Array.from({ length: 300 }, (_, n): Row => ({ id: id(5000 + n), seq: n + 1, deletedAt: null }));
    server.rows = [...stamped, ...unstamped];
    stamped[3].deletedAt = '2026-12-01T00:00:00.000Z';

    const read = await readAllRows('attachment', scope, { signal: new AbortController().signal });
    expect(read).toHaveLength(1499);
    expect(new Set(read.map((row) => row.id)).size).toBe(1499);
    expect(read.map((row) => row.id)).not.toContain(stamped[3].id);
  });
});
