import '~/query/tests/query-client-env';
import { appConfig } from 'shared';
import { collectBundle, finishBundle } from 'shared/bundle/finish-bundle';
import { browserZipLimits } from 'shared/bundle/limits';
import type { BundleManifestContent } from 'shared/bundle/manifest';
import { asRecord } from 'shared/utils/as-record';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleSection, ExportLevel } from '~/modules/bundle/types';
import type { RowBase } from '~/query/lists/types';

const rows: Record<string, Record<string, unknown>[]> = {};
const declared: Record<string, BundleSection> = {};
const declaredChannels: Record<string, BundleSection> = {};
/** The organization read throws each status in `failures` in turn, then answers `row`, or a 404 when `row` is null. */
const organizationRead: { row: Record<string, unknown> | null; failures: (403 | 500)[] } = { row: null, failures: [] };

vi.mock('~/utils/wait-for', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/wait-for')>();
  return { ...actual, waitFor: () => Promise.resolve(), pause: (_ms: number, signal?: AbortSignal) => actual.pause(0, signal) };
});
vi.mock('~/query/query-client', async () => ({ queryClient: new (await import('@tanstack/react-query')).QueryClient() }));
vi.mock('~/modules/bundle/on-demand/read-all-rows', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readAllRows: async (entityType: string) => (rows[entityType] ?? []).map((row) => ({ ...row })),
}));
vi.mock('~/query/lists/entity-query-registry', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    getEntityRangeFetch: () => async () => ({ results: [], totalSize: 0 }),
    getEntityListFetch: () => async () => ({ results: [], totalSize: 0 }),
  };
});
vi.mock('~/lib/entity-modules', () => ({
  getDeclaredBundleSection: (entityType: string) => declared[entityType],
  getDeclaredChannelBundleSection: (entityType: string) => declaredChannels[entityType],
  getChannelListQuery: () => undefined,
  getChannelReader: (entityType: string) =>
    entityType === 'organization'
      ? async () => {
          const { ApiError } = await import('~/lib/api');
          const failure = organizationRead.failures.shift();
          if (failure) throw new ApiError({ status: failure });
          if (!organizationRead.row) throw new ApiError({ status: 404 });
          return { ...organizationRead.row };
        }
      : undefined,
}));

const { channelBundleEntries, rowsBundleEntries } = await import('~/modules/bundle/on-demand/channel-bundle');

const scope = { tenantId: 't', organizationId: 'o', entityType: 'organization' as const, id: 'o', name: 'Acme' };
const paragraph = (text: string, children: unknown[] = []) => ({ type: 'paragraph', content: [{ type: 'text', text, styles: {} }], children });
const row = (id: string, name: string, description: string) => ({ id, name, description, organizationId: 'o' });

// An app's other product types export beside the attachments, with no rows in these tests
const sectionOf = (content: BundleManifestContent, entityType: string) => content.sections.find((section) => section.entityType === entityType);
const pathsIn = (entries: { path: string }[], folder: string) => entries.map(({ path }) => path).filter((path) => path.startsWith(folder));

const deep = () => {
  let blocks: unknown[] = [paragraph('bottom')];
  for (let level = 0; level < 20_000; level++) blocks = [{ type: 'paragraph', children: blocks }];
  return JSON.stringify(blocks);
};

const options = (level: ExportLevel = 'files') => ({ level, signal: new AbortController().signal, onProgress: () => {} });

afterEach(() => {
  rows.attachment = [];
  delete declared.attachment;
  delete declaredChannels.organization;
  Object.assign(organizationRead, { row: null, failures: [] });
});

// Descriptions are anyone's stored text: one row must not fail the export or carry markup into its document.
describe('channelBundleEntries of hostile rows', () => {
  it('writes a document for every row, whatever its description holds', async () => {
    rows.attachment = [
      row('a1', 'Null block', '[null]'),
      row('a2', 'Odd children', '[{"type":"paragraph","children":{"length":1}},{"type":"paragraph","children":[null]}]'),
      row('a3', 'Deep', deep()),
      row('a4', 'Fine', JSON.stringify([paragraph('Fine', [paragraph('kept child')]), paragraph('body')])),
    ];

    const { entries, content } = await collectBundle(channelBundleEntries(scope, options()));
    // A section that declares no folder writes its documents in a folder named after its type
    expect(pathsIn(entries, 'attachment/')).toEqual([
      'attachment/Null block.md',
      'attachment/Odd children.md',
      'attachment/Deep.md',
      'attachment/Fine.md',
    ]);
    expect(entries.find(({ path }) => path === 'attachment/Fine.md')).toMatchObject({ text: '---\nid: "a4"\n---\n\n# Fine\n\nkept child\n\nbody\n' });
    expect(sectionOf(content, 'attachment')).toEqual({ entityType: 'attachment', version: 1, count: 4, data: ['data/attachment.jsonl'] });
  });

  it('keeps the record of a row its section fails on, leaves out only its documents, and counts it', async () => {
    rows.attachment = [row('a1', 'Breaks', '[]'), row('a2', 'Works', '[]')];
    declared.attachment = {
      version: 2,
      record: (attachment) => {
        if (attachment.id === 'a1') throw new TypeError('section bug');
        return { id: attachment.id };
      },
      documents: (attachment) => {
        if (attachment.id === 'a1') throw new TypeError('section bug');
        return [{ path: `attachment/${attachment.id}.md`, text: 'ok' }];
      },
    };

    const { entries, content } = await collectBundle(channelBundleEntries(scope, options()));
    expect(entries.find(({ path }) => path === 'data/attachment.jsonl')).toMatchObject({ text: expect.stringContaining('"name":"Breaks"') });
    expect(pathsIn(entries, 'attachment/')).toEqual(['attachment/a2.md']);
    expect(sectionOf(content, 'attachment')).toEqual({
      entityType: 'attachment',
      version: 2,
      count: 2,
      data: ['data/attachment.jsonl'],
      failedRows: 1,
    });
  });

  it('writes a hostile name as plain text in its heading', async () => {
    rows.attachment = [row('a1', '<img src=x onerror=alert(1)> [x](javascript:alert(1))\n# forged', '[]')];
    const { entries } = await collectBundle(channelBundleEntries(scope, options()));
    const document = entries.find((entry) => entry.path.startsWith('attachment/'));
    expect(document && 'text' in document && document.text.split('\n')[4]).toBe(
      '# \\<img src=x onerror=alert(1)> \\[x\\](javascript:alert(1)) # forged',
    );
  });
});

describe('channelBundleEntries reserved paths', () => {
  it('numbers a document at the readme path in any letter case, and writes no part or table for a type without rows', async () => {
    rows.attachment = [row('a1', 'Breaks', '[]'), row('a2', 'Works, "quoted"', '[]')];
    declared.attachment = {
      version: 1,
      record: (attachment) => ({ id: attachment.id }),
      documents: (attachment) => [{ path: 'readme.md', text: String(attachment.id) }],
      table: { name: 'attachments', columns: ['Name'], cells: (attachment) => [String(asRecord(attachment).name)] },
    };

    const { entries } = await collectBundle(channelBundleEntries(scope, options()));
    // On a case-insensitive file system `readme.md` is the bundle's own README.md
    expect(pathsIn(entries, 'readme')).toEqual(['readme (2).md', 'readme (3).md']);

    rows.attachment = [];
    const empty = await collectBundle(channelBundleEntries(scope, options()));
    expect(empty.entries.some(({ path }) => path.endsWith('.csv'))).toBe(false);
    expect(sectionOf(empty.content, 'attachment')).toEqual({ entityType: 'attachment', version: 1, count: 0, data: [] });
  });
});

describe('channelBundleEntries files', () => {
  it('counts the files it cannot pack, which the server would not sign', async () => {
    // An attachment's section links its own file, like the attachment module's section does
    declared.attachment = {
      version: 1,
      record: (attachment) => ({ id: attachment.id }),
      documents: (attachment, { file }) => [file(attachment.id) ?? []].flat(),
    };
    rows.attachment = [
      { id: 'a1', filename: 'kept.pdf', bucketName: appConfig.s3.privateBucketName, keys: { original: 'o/u/kept.pdf' }, organizationId: 'o' },
      { id: 'a2', filename: 'seed.pdf', bucketName: appConfig.s3.publicBucketName, keys: { original: 'seed/v1/seed.pdf' }, organizationId: 'o' },
    ];
    const { entries, content } = await collectBundle(channelBundleEntries(scope, options()));
    expect(entries.filter((entry) => 'attachmentId' in entry).map(({ path }) => path)).toEqual(['files/kept.pdf']);
    expect(content.filesLeftOut).toBe(1);
  });
});

const cleo = { id: 'u-cleo', name: 'Cleo', kind: 'user', slug: 'cleo', thumbnailUrl: null };

// The channels an export names are data too: their rows, never what the exporter's own read adds to them.
describe('channelBundleEntries channel sections', () => {
  it("writes the scope's row as its type's section, without the reader's fields, and its writer among the people", async () => {
    organizationRead.row = {
      id: 'o',
      name: 'Acme',
      createdBy: cleo,
      included: { membership: { role: 'admin' }, counts: { attachment: 9 } },
      ancestorSlugs: {},
      stx: { mutationId: 'm1' },
    };

    const { entries, content } = await collectBundle(channelBundleEntries(scope, options()));
    const lines = entries.find(({ path }) => path === 'data/organization.jsonl');
    expect(lines && 'text' in lines && JSON.parse(lines.text)).toEqual({ id: 'o', name: 'Acme', createdBy: cleo });
    expect(content.sections[0]).toEqual({ entityType: 'organization', version: 1, count: 1, data: ['data/organization.jsonl'] });
    expect(content.people).toContainEqual({ id: 'u-cleo', name: 'Cleo' });
  });

  it('writes no row of a scope it may not read, still under its name, and fails on any other failure', async () => {
    organizationRead.failures = [403];
    const { content } = await collectBundle(channelBundleEntries(scope, options()));
    expect(content.channels).toEqual([{ entityType: 'organization', id: 'o', name: 'Acme', parentId: null }]);
    expect(sectionOf(content, 'organization')).toBeUndefined();

    organizationRead.row = { id: 'o', name: 'Acme' };
    organizationRead.failures = [500];
    await expect(collectBundle(channelBundleEntries(scope, options()))).rejects.toMatchObject({ status: 500 });
  });
});

// An organization past the browser zip's entry cap still exports in one action: its data and tables are a few entries.
describe('channelBundleEntries without documents', () => {
  it('writes the records and tables alone, and says so, where the documents would not fit one zip', async () => {
    rows.attachment = Array.from({ length: browserZipLimits.browserZipEntries + 10 }, (_, index) => row(`a${index}`, `File ${index}`, '[]'));
    declared.attachment = {
      version: 1,
      record: (attachment) => ({ id: attachment.id }),
      documents: (attachment) => [{ path: `attachment/${attachment.id}.md`, text: 'a file' }],
      table: { name: 'attachments', columns: ['ID'], cells: (attachment) => [attachment.id] },
    };

    const withDocuments = await collectBundle(channelBundleEntries(scope, options('documents')));
    expect(finishBundle(withDocuments.entries, withDocuments.content, browserZipLimits)).toHaveProperty('refusal');

    const dataOnly = await collectBundle(channelBundleEntries(scope, options('data')));
    expect(dataOnly.entries.map(({ path }) => path)).toEqual(['data/attachment.jsonl', 'attachments.csv']);
    expect(dataOnly.content.dataOnly).toBe(true);
    const finished = finishBundle(dataOnly.entries, dataOnly.content, browserZipLimits);
    expect('volumes' in finished && finished.volumes[0].textEntries.length).toBe(5);
  });
});

// A declared folder never mixes documents with the data, the files or another section's documents.
describe('channelBundleEntries document folders', () => {
  it("numbers a declared folder that meets data/, files/ or an earlier section's folder, in any letter case", async () => {
    const { defaultBundleSection } = await import('~/modules/bundle/sections');
    const documentPaths = async () => {
      const { entries } = await collectBundle(channelBundleEntries(scope, options()));
      return entries.map(({ path }) => path).filter((path) => path.endsWith('.md'));
    };
    organizationRead.row = { id: 'o', name: 'Acme', description: '[]' };
    rows.attachment = [row('a1', 'Works', '[]')];

    declaredChannels.organization = { ...defaultBundleSection, folder: 'Data' };
    declared.attachment = { ...defaultBundleSection, folder: 'FILES' };
    expect(await documentPaths()).toEqual(['Data (2)/Acme.md', 'FILES (2)/Works.md']);

    declaredChannels.organization = { ...defaultBundleSection, folder: 'notes' };
    declared.attachment = { ...defaultBundleSection, folder: 'Notes' };
    expect(await documentPaths()).toEqual(['notes/Acme.md', 'Notes (2)/Works.md']);
  });
});

// Each section's table of values becomes a CSV file, named in the manifest and the readme.
describe('rowsBundleEntries tables', () => {
  const bom = String.fromCharCode(0xfeff);
  const created = new Date('2026-11-01T09:00:00Z');
  const cells = vi.fn((row: RowBase) => {
    if (row.id === 'a2') throw new TypeError('section bug');
    return [String(asRecord(row).name), created, true];
  });
  const tableSection = (name: string): BundleSection => ({
    version: 1,
    record: (row) => ({ id: row.id }),
    documents: () => [],
    table: { name, columns: ['Name', 'Created', 'Open'], cells },
  });
  const exportRows = async () => {
    const bundleRows = new Map([['attachment' as const, [row('a1', 'Brief', '[]'), row('a2', 'Breaks', '[]')]]]);
    const { entries, content } = await collectBundle(rowsBundleEntries(scope, bundleRows, { ...options(), createdAt: new Date().toISOString() }));
    const finished = finishBundle(entries, content);
    if ('refusal' in finished) throw new Error(finished.refusal);
    const readme = finished.volumes[0].textEntries.find(({ path }) => path === 'README.md')?.text ?? '';
    return { entries, sections: finished.manifest.sections, readme };
  };

  beforeEach(() => {
    organizationRead.row = { id: 'o', name: 'Acme' };
    declaredChannels.organization = tableSection('organizations');
    declared.attachment = tableSection('attachments');
    cells.mockClear();
  });

  it('writes a CSV per table, a row whose cells throw left out and counted', async () => {
    const { entries, sections, readme } = await exportRows();
    expect(entries.find(({ path }) => path === 'attachments.csv')).toEqual({
      path: 'attachments.csv',
      text: `${bom}Name,Created,Open\nBrief,2026-11-01 09:00:00,yes`,
    });
    expect(sections).toEqual([
      { entityType: 'organization', version: 1, count: 1, data: ['data/organization.jsonl'], table: 'organizations.csv' },
      { entityType: 'attachment', version: 1, count: 2, data: ['data/attachment.jsonl'], table: 'attachments.csv', failedRows: 1 },
    ]);
    expect(readme).toContain('- `attachments.csv`: the attachment rows as a spreadsheet.');
    expect(readme).toContain('A `.csv` file opens in a spreadsheet.');
  });

  it('numbers a table name two sections share, each section naming its own file', async () => {
    declared.attachment = tableSection('organizations');
    const { entries, sections, readme } = await exportRows();
    expect(sections.map(({ table }) => table)).toEqual(['organizations.csv', 'organizations (2).csv']);
    expect((entries.find(({ path }) => path === 'organizations (2).csv') as { text: string }).text).toContain('Brief');
    expect(readme).toContain('- `organizations (2).csv`: the attachment rows as a spreadsheet.');
    expect(readme).not.toContain('other file');
  });
});
