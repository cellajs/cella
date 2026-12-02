import '~/query/tests/query-client-env';
import { describe, expect, it, vi } from 'vitest';

vi.mock('~/utils/wait-for', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/wait-for')>();
  return { ...actual, waitFor: () => Promise.resolve(), pause: (_ms: number, signal?: AbortSignal) => actual.pause(0, signal) };
});
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ state: { matches: [] } }) }));

type Row = { id: string; seq: number; deletedAt: string | null };
type Query = { afterSeq?: number; untilSeq?: number; maxPageSize: number; skip?: number; exactTotal?: boolean };

/**
 * The attachments the server holds, and deletes CDC has not processed yet. The organization-wide list's total is the
 * counter unless `exactTotal` asks for a count: the counter lacks a row CDC has not stamped and still holds those deletes.
 */
const server = { rows: [] as Row[], unprocessedDeletes: 0 };

vi.mock('sdk', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listAttachments: async ({ query: { afterSeq, untilSeq = 0, maxPageSize, skip = 0, exactTotal } }: { query: Query }) => {
      if (afterSeq !== undefined) {
        const results = server.rows
          .filter((row) => row.seq > afterSeq && row.seq <= untilSeq)
          .sort((a, b) => a.seq - b.seq)
          .slice(0, maxPageSize);
        return { results, totalSize: results.length };
      }
      const listed = server.rows.filter((row) => row.deletedAt === null);
      const counter = listed.filter((row) => row.seq > 0).length + server.unprocessedDeletes;
      return { results: listed.slice(skip, skip + maxPageSize), totalSize: exactTotal ? listed.length : counter };
    },
  };
});

const { readAllRows } = await import('~/modules/bundle/on-demand/read-all-rows');
await import('~/modules/attachment/query');

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const stamped = (count: number): Row[] => Array.from({ length: count }, (_, n) => ({ id: id(n), seq: n + 1, deletedAt: null }));
const scope = { tenantId: 't', organizationId: 'o' };

// An export decides by the list's total whether its range read missed a row: a counter that trails the change stream misleads it
describe('readAllRows of attachments while the organization counter trails', () => {
  it('reads a row CDC has not stamped, which the counter lacks', async () => {
    server.rows = [...stamped(500), { id: id(9000), seq: 0, deletedAt: null }];
    server.unprocessedDeletes = 0;
    expect((await readAllRows('attachment', scope)).map((row) => row.id)).toContain(id(9000));
  });

  it('reads every live row while the counter still holds a row deleted meanwhile', async () => {
    server.rows = stamped(500);
    server.rows[3].deletedAt = '2026-12-01T00:00:00.000Z';
    server.unprocessedDeletes = 1;
    expect(await readAllRows('attachment', scope)).toHaveLength(499);
  });
});
