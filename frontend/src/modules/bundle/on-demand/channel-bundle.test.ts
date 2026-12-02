import '~/query/tests/query-client-env';
import { appConfig } from 'shared';
import { collectBundle, finishBundle } from 'shared/bundle/finish-bundle';
import { browserZipLimits } from 'shared/bundle/limits';
import type { BundleManifestContent } from 'shared/bundle/manifest';
import type { BundleTable, BundleTableWriter } from 'shared/bundle/tables';
import { asRecord } from 'shared/utils/as-record';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleSection, TableWriterSetting } from '~/modules/bundle/types';
import type { ItemData } from '~/query/basic/types';

const rows: Record<string, Record<string, unknown>[]> = {};
/** What the app's pinned `tableWriter` holds: a test sets it as an app would. */
const appSetting: { tableWriter: TableWriterSetting } = { tableWriter: undefined };
const declared: Record<string, BundleSection> = {};
const declaredChannels: Record<string, BundleSection> = {};
/** The row a read of the organization answers, a 404 without one, after the failures it answers first, by status. */
const organizationRead: { row: Record<string, unknown> | null; failures: (403 | 429 | 500)[] } = { row: null, failures: [] };

vi.mock('~/utils/wait-for', () => ({ waitFor: () => Promise.resolve() }));
vi.mock('~/query/query-client', async () => ({ queryClient: new (await import('@tanstack/react-query')).QueryClient() }));
vi.mock('~/modules/bundle/on-demand/read-all-rows', () => ({
  readAllRows: async (entityType: string) => (rows[entityType] ?? []).map((row) => ({ ...row })),
}));
vi.mock('~/query/basic/entity-query-registry', async (importOriginal) => {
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

vi.mock('~/modules/bundle/table-writer.app', () => ({
  get tableWriter() {
    return appSetting.tableWriter;
  },
}));

const { channelBundleEntries, rowsBundleEntries } = await import('~/modules/bundle/on-demand/channel-bundle');

const scope = { tenantId: 't', organizationId: 'o', entityType: 'organization' as const, id: 'o', name: 'Acme' };
const paragraph = (text: string, children: unknown[] = []) => ({ type: 'paragraph', content: [{ type: 'text', text, styles: {} }], children });
const row = (id: string, name: string, description: string) => ({ id, name, description, organizationId: 'o' });

// An app's other product types export beside the attachments, without rows here
const sectionOf = (content: BundleManifestContent, entityType: string) => content.sections.find((section) => section.entityType === entityType);
const pathsIn = (entries: { path: string }[], folder: string) => entries.map(({ path }) => path).filter((path) => path.startsWith(folder));

const deep = () => {
  let blocks: unknown[] = [paragraph('bottom')];
  for (let level = 0; level < 20_000; level++) blocks = [{ type: 'paragraph', children: blocks }];
  return JSON.stringify(blocks);
};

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

    const { entries, content } = await collectBundle(channelBundleEntries(scope));
    // A section that declares no folder writes its documents in one named after its type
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

    const { entries, content } = await collectBundle(channelBundleEntries(scope));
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
    const { entries } = await collectBundle(channelBundleEntries(scope));
    const document = entries.find((entry) => entry.path.startsWith('attachment/'));
    expect(document && 'text' in document && document.text.split('\n')[4]).toBe(
      '# \\<img src=x onerror=alert(1)> \\[x\\](javascript:alert(1)) # forged',
    );
  });
});

// A section's table is what a spreadsheet opens: Excel reads its text right only after a byte order mark.
describe('channelBundleEntries tables', () => {
  it('writes one CSV per section with rows, leaves out and counts a row whose cells fail, and keeps the readme path free', async () => {
    rows.attachment = [row('a1', 'Breaks', '[]'), row('a2', 'Works, "quoted"', '[]')];
    declared.attachment = {
      version: 1,
      record: (attachment) => ({ id: attachment.id }),
      documents: (attachment) => [{ path: 'readme.md', text: String(attachment.id) }],
      table: {
        name: 'attachments',
        columns: ['Name', 'Tags'],
        cells: (attachment) => {
          if (attachment.id === 'a1') throw new TypeError('section bug');
          return [String(asRecord(attachment).name), ['a', 'b']];
        },
      },
    };

    const { entries, content } = await collectBundle(channelBundleEntries(scope));
    expect(entries.find(({ path }) => path === 'attachments.csv')).toEqual({
      path: 'attachments.csv',
      text: '﻿Name,Tags\n"Works, ""quoted""","a, b"',
    });
    expect(sectionOf(content, 'attachment')).toMatchObject({ table: 'attachments.csv', failedRows: 1 });
    // On a case-insensitive file system `readme.md` is the bundle's own README.md
    expect(pathsIn(entries, 'readme')).toEqual(['readme (2).md', 'readme (3).md']);

    rows.attachment = [];
    const empty = await collectBundle(channelBundleEntries(scope));
    expect(empty.entries.some(({ path }) => path.endsWith('.csv'))).toBe(false);
    // A type without rows writes no empty part
    expect(sectionOf(empty.content, 'attachment')).toEqual({ entityType: 'attachment', version: 1, count: 0, data: [] });
  });
});

describe('channelBundleEntries files', () => {
  it('counts the files it cannot pack, which the server would not sign', async () => {
    // An attachment's section links its own file, as the attachment module's does
    declared.attachment = {
      version: 1,
      record: (attachment) => ({ id: attachment.id }),
      documents: (attachment, { file }) => [file(attachment.id) ?? []].flat(),
    };
    rows.attachment = [
      { id: 'a1', filename: 'kept.pdf', bucketName: appConfig.s3.privateBucketName, keys: { original: 'o/u/kept.pdf' }, organizationId: 'o' },
      { id: 'a2', filename: 'seed.pdf', bucketName: appConfig.s3.publicBucketName, keys: { original: 'seed/v1/seed.pdf' }, organizationId: 'o' },
    ];
    const { entries, content } = await collectBundle(channelBundleEntries(scope));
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

    const { entries, content } = await collectBundle(channelBundleEntries(scope));
    const lines = entries.find(({ path }) => path === 'data/organization.jsonl');
    expect(lines && 'text' in lines && JSON.parse(lines.text)).toEqual({ id: 'o', name: 'Acme', createdBy: cleo });
    expect(content.sections[0]).toEqual({ entityType: 'organization', version: 1, count: 1, data: ['data/organization.jsonl'] });
    expect(content.people).toContainEqual({ id: 'u-cleo', name: 'Cleo' });
  });

  it("holds the scope's row written by the section its module declares, after waiting out a rate limit", async () => {
    organizationRead.row = { id: 'o', name: 'Acme' };
    organizationRead.failures = [429];
    declaredChannels.organization = {
      version: 3,
      record: (organization) => ({ id: organization.id }),
      documents: () => [],
      table: { name: 'organizations', columns: ['Name'], cells: (organization) => [String(asRecord(organization).name)] },
    };

    const { entries, content } = await collectBundle(channelBundleEntries(scope));
    expect(content.sections[0]).toEqual({
      entityType: 'organization',
      version: 3,
      count: 1,
      data: ['data/organization.jsonl'],
      table: 'organizations.csv',
    });
    expect(entries.find(({ path }) => path === 'organizations.csv')).toEqual({ path: 'organizations.csv', text: '﻿Name\nAcme' });
  });

  it('writes no row of a scope it may not read, still under its name, and fails on any other failure', async () => {
    organizationRead.failures = [403];
    const { content } = await collectBundle(channelBundleEntries(scope));
    expect(content.channels).toEqual([{ entityType: 'organization', id: 'o', name: 'Acme', parentId: null }]);
    expect(sectionOf(content, 'organization')).toBeUndefined();

    organizationRead.row = { id: 'o', name: 'Acme' };
    organizationRead.failures = [500];
    await expect(collectBundle(channelBundleEntries(scope))).rejects.toMatchObject({ status: 500 });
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

    const withDocuments = await collectBundle(channelBundleEntries(scope, { includeFiles: false }));
    expect(finishBundle(withDocuments.entries, withDocuments.content, browserZipLimits)).toHaveProperty('refusal');

    const dataOnly = await collectBundle(channelBundleEntries(scope, { includeFiles: true, includeDocuments: false }));
    expect(dataOnly.entries.map(({ path }) => path)).toEqual(['data/attachment.jsonl', 'attachments.csv']);
    expect(dataOnly.content.dataOnly).toBe(true);
    const finished = finishBundle(dataOnly.entries, dataOnly.content, browserZipLimits);
    expect('volumes' in finished && finished.volumes[0].textEntries.length).toBe(5);
  });
});

// A folder is a name the section declares: documents never land among the data, the files or another section's documents.
describe('channelBundleEntries document folders', () => {
  it("numbers a declared folder that meets data/, files/ or an earlier section's folder, in any letter case", async () => {
    const { defaultBundleSection } = await import('~/modules/bundle/sections');
    const documentPaths = async () => {
      const { entries } = await collectBundle(channelBundleEntries(scope));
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

// A section declares its table as values; the writer decides the format: a CSV each by default, one file an app's writer
// chooses, or none. The manifest and the readme name whatever it wrote, and an answer that loses a table fails the export.
describe('rowsBundleEntries table writers', () => {
  const bom = String.fromCharCode(0xfeff);
  const created = new Date('2026-11-01T09:00:00Z');
  const cells = vi.fn((row: ItemData) => {
    if (row.id === 'a2') throw new TypeError('section bug');
    return [String(asRecord(row).name), created, true];
  });
  const tableSection = (name: string): BundleSection => ({
    version: 1,
    record: (row) => ({ id: row.id }),
    documents: () => [],
    table: { name, columns: ['Name', 'Created', 'Open'], cells },
  });
  const bundleRows = () => new Map([['attachment' as const, [row('a1', 'Brief', '[]'), row('a2', 'Breaks', '[]')]]]);
  const exportWith = async (options: { signal?: AbortSignal; readFiles?: () => Promise<ItemData[]> } = {}) => {
    const { entries, content } = await collectBundle(rowsBundleEntries(scope, bundleRows(), options));
    const finished = finishBundle(entries, content);
    if ('refusal' in finished) throw new Error(finished.refusal);
    const readme = finished.volumes[0].textEntries.find(({ path }) => path === 'README.md')?.text ?? '';
    return { entries, sections: finished.manifest.sections, readme };
  };
  const useWriter = (writer: BundleTableWriter) => {
    const load = vi.fn(async () => writer);
    appSetting.tableWriter = load;
    return load;
  };
  // Every table a sheet of one text file at `path`: a text format, as entries are text until binary ones exist
  const oneFileWriter = (path: string) =>
    vi.fn<BundleTableWriter>((tables) => [
      { entry: { path, text: tables.map(({ name, rows }) => `${name}: ${rows.length}`).join('\n') }, tables: tables.map(({ name }) => name) },
    ]);
  const failure = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: unknown) => error as Error,
    );

  // Two tables: the organization's own row, which its read answers, and its attachments
  beforeEach(() => {
    organizationRead.row = { id: 'o', name: 'Acme' };
    declaredChannels.organization = tableSection('organizations');
    declared.attachment = tableSection('attachments');
    cells.mockClear();
  });
  afterEach(() => {
    appSetting.tableWriter = undefined;
  });

  it('writes a CSV per table where the app sets no writer, a row whose cells throw left out and counted', async () => {
    const { entries, sections, readme } = await exportWith();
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
    const { entries, sections, readme } = await exportWith();
    expect(sections.map(({ table }) => table)).toEqual(['organizations.csv', 'organizations (2).csv']);
    expect((entries.find(({ path }) => path === 'organizations (2).csv') as { text: string }).text).toContain('Brief');
    expect(readme).toContain('- `organizations (2).csv`: the attachment rows as a spreadsheet.');
    expect(readme).not.toContain('other file');
  });

  it("loads the app's writer when an export runs, hands it every table in one call with the signal, and names each sheet", async () => {
    const writer = oneFileWriter('tables.txt');
    const load = useWriter(writer);
    expect(load).not.toHaveBeenCalled();

    const { entries, sections, readme } = await exportWith();
    expect(load).toHaveBeenCalledOnce();
    expect(writer).toHaveBeenCalledOnce();
    expect(writer).toHaveBeenCalledWith(
      [
        { name: 'organizations', entityType: 'organization', columns: ['Name', 'Created', 'Open'], rows: [['Acme', created, true]] },
        { name: 'attachments', entityType: 'attachment', columns: ['Name', 'Created', 'Open'], rows: [['Brief', created, true]] },
      ],
      { signal: expect.any(AbortSignal) },
    );
    expect(entries.filter(({ path }) => !path.startsWith('data/'))).toEqual([{ path: 'tables.txt', text: 'organizations: 1\nattachments: 1' }]);
    expect(sections.map(({ table, sheet, failedRows }) => [table, sheet, failedRows])).toEqual([
      ['tables.txt', 'organizations', undefined],
      ['tables.txt', 'attachments', 1],
    ]);
    expect(readme).toContain(
      '- `tables.txt`: a spreadsheet with a sheet for each: the organization rows in `organizations`, the attachment rows in `attachments`.\n- `data/organization.jsonl`',
    );
    // Only a known spreadsheet kind is said to open in one
    expect(readme).not.toContain('opens in a spreadsheet');
  });

  it('places each table by the file that names it, whatever order the writer answers in', async () => {
    useWriter((tables) =>
      [...tables].sort((a, b) => a.name.localeCompare(b.name)).map(({ name }) => ({ entry: { path: `${name}.txt`, text: name }, tables: [name] })),
    );
    const { sections } = await exportWith();
    expect(sections.map(({ entityType, table, sheet }) => [entityType, table, sheet])).toEqual([
      ['organization', 'organizations.txt', undefined],
      ['attachment', 'attachments.txt', undefined],
    ]);
  });

  it('makes a path the writer proposes safe and unique, a reserved one included', async () => {
    useWriter(oneFileWriter('README.md'));
    const { entries, sections } = await exportWith();
    expect(entries.map(({ path }) => path)).toContain('README (2).md');
    expect(sections.map(({ table }) => table)).toEqual(['README (2).md', 'README (2).md']);
  });

  it.each([
    ['a table in no file', () => [{ entry: { path: 'a.txt', text: '' }, tables: ['organizations'] }], 'wrote no file for the attachments table'],
    [
      'a table in two files',
      () => [
        { entry: { path: 'a.txt', text: '' }, tables: ['organizations', 'attachments'] },
        { entry: { path: 'b.txt', text: '' }, tables: ['attachments'] },
      ],
      'put the attachments table in two files',
    ],
    [
      'a table it was not given',
      () => [{ entry: { path: 'a.txt', text: '' }, tables: ['organizations', 'attachments', 'people'] }],
      'not given: people',
    ],
    [
      'one path for two files',
      () => [
        { entry: { path: 'Sheet.txt', text: '' }, tables: ['organizations'] },
        { entry: { path: 'sheet.txt', text: '' }, tables: ['attachments'] },
      ],
      'proposed sheet.txt for two files',
    ],
  ])('fails the export, named, on an answer with %s', async (_, answer, message) => {
    useWriter(answer as BundleTableWriter);
    const error = await failure(exportWith());
    expect(error).toMatchObject({ name: 'TableWriterError' });
    expect(error?.message).toContain(message);
  });

  // The checks hold the writer to the tables it was given, whatever it does to the array it receives
  it.each([
    [
      'drops a table it skips from its array',
      ((tables) => {
        const list = tables as BundleTable[];
        list.splice(1);
        return list.map(({ name }) => ({ entry: { path: `${name}.txt`, text: '' }, tables: [name] }));
      }) satisfies BundleTableWriter,
      'wrote no file for the attachments table',
    ],
    [
      'pushes a table into its array',
      ((tables) => {
        const list = tables as BundleTable[];
        list.push({ name: 'extra', entityType: 'attachment', columns: [], rows: [] });
        return list.map(({ name }) => ({ entry: { path: `${name}.txt`, text: '' }, tables: [name] }));
      }) satisfies BundleTableWriter,
      'not given: extra',
    ],
  ])('fails the export when the writer %s', async (_, writer, message) => {
    useWriter(writer);
    const error = await failure(exportWith());
    expect(error).toMatchObject({ name: 'TableWriterError' });
    expect(error?.message).toContain(message);
  });

  it('fails the export when the writer throws', async () => {
    useWriter(() => {
      throw new Error('writer broke');
    });
    await expect(exportWith()).rejects.toThrow('writer broke');
  });

  it('loads the writer before any read, and fails there on a loader that rejects or gives no function', async () => {
    const readFiles = vi.fn(async () => []);
    appSetting.tableWriter = () => Promise.reject(new Error('chunk failed'));
    await expect(exportWith({ readFiles })).rejects.toThrow('chunk failed');
    expect(readFiles).not.toHaveBeenCalled();

    appSetting.tableWriter = (async () => ({ default: oneFileWriter('a.txt') })) as never;
    const error = await failure(exportWith({ readFiles }));
    expect(error).toMatchObject({ name: 'TableWriterError', message: expect.stringContaining('no function') });
    expect(readFiles).not.toHaveBeenCalled();
  });

  it('runs neither the loader on a stopped export nor the writer once it stops', async () => {
    const writer = oneFileWriter('a.txt');
    const load = useWriter(writer);
    const stopped = new AbortController();
    stopped.abort();
    await expect(exportWith({ signal: stopped.signal })).rejects.toThrow();
    expect(load).not.toHaveBeenCalled();

    const stopping = new AbortController();
    cells.mockImplementationOnce((row: ItemData) => {
      stopping.abort();
      return [String(asRecord(row).name), created, true];
    });
    await expect(exportWith({ signal: stopping.signal })).rejects.toThrow();
    expect(writer).not.toHaveBeenCalled();
  });

  it('never loads the writer for an export without tables', async () => {
    const load = useWriter(oneFileWriter('a.txt'));
    delete declaredChannels.organization;
    delete declared.attachment;
    await exportWith();
    expect(load).not.toHaveBeenCalled();
  });

  it('hands over a table whose every row failed its cells, with no rows', async () => {
    cells.mockImplementation(() => {
      throw new TypeError('section bug');
    });
    const { entries, sections } = await exportWith();
    cells.mockReset();
    expect(entries.find(({ path }) => path === 'organizations.csv')).toEqual({ path: 'organizations.csv', text: `${bom}Name,Created,Open` });
    expect(sections[0]).toMatchObject({ table: 'organizations.csv', failedRows: 1 });
  });

  it('writes no spreadsheet when the app turns the writer off', async () => {
    appSetting.tableWriter = null;
    const { entries, sections, readme } = await exportWith();
    expect(entries.map(({ path }) => path)).toEqual(['data/organization.jsonl', 'data/attachment.jsonl']);
    // No spreadsheet row to miss: the cells never run, and no row fails on them
    expect(cells).not.toHaveBeenCalled();
    expect(sections).toEqual([
      { entityType: 'organization', version: 1, count: 1, data: ['data/organization.jsonl'] },
      { entityType: 'attachment', version: 1, count: 2, data: ['data/attachment.jsonl'] },
    ]);
    expect(readme).not.toContain('spreadsheet');
  });
});
