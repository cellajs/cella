import { describe, expect, it } from 'vitest';
import type { BundleEntry } from './entries.ts';
import type { BundleManifest } from './manifest.ts';
import { bundleReadme } from './readme.ts';

const manifest = (changes: Partial<BundleManifest> = {}): BundleManifest => ({
  format: 'bundle-manifest',
  version: 1,
  app: { slug: 'acme', name: 'Acme' },
  createdAt: '2026-12-01T09:41:07.000+01:00',
  scope: { entityType: 'project', id: 'p1', name: 'Website' },
  channels: [{ entityType: 'project', id: 'p1', name: 'Website', parentId: null }],
  people: [],
  sections: [
    { entityType: 'task', version: 1, count: 2, data: ['data/task.jsonl'], table: 'tasks.csv' },
    { entityType: 'label', version: 1, count: 1, data: ['data/label.jsonl'] },
    { entityType: 'attachment', version: 1, count: 0, data: [] },
  ],
  skipped: [],
  fileList: 'data/files.jsonl',
  fileCount: 0,
  volumeCount: 1,
  ...changes,
});

const entries: BundleEntry[] = [
  { path: 'tasks.csv', text: '' },
  { path: 'data/task.jsonl', text: '' },
  { path: 'data/label.jsonl', text: '' },
  { path: 'tasks/Website/T1 One.md', text: '' },
  { path: 'tasks/Website/T2 Two.md', text: '' },
  { path: 'labels/Bug.md', text: '' },
];

// The readme is the first file a person or an agent opens in the zip: it must say what each file holds.
describe('bundleReadme', () => {
  it('names the scope, the moment in UTC, each section with its table and data, and the documents per folder', () => {
    expect(bundleReadme(manifest(), entries)).toBe(
      [
        '# Website',
        '',
        'This zip is an export of the project Website from Acme, made on 2026-12-01 at 08:41 UTC. It holds what the account that made it could read.',
        '',
        '## What is in this zip',
        '',
        '- `manifest.json`: what this export holds. It names the channels and people that rows refer to by id, and has one section per kind of row.',
        '- `tasks.csv`: the task rows as a spreadsheet.',
        '- `data/task.jsonl`: 2 task rows.',
        '- `data/label.jsonl`: 1 label row.',
        '- No attachment rows.',
        '- `labels/`: 1 Markdown document.',
        '- `tasks/`: 2 Markdown documents.',
        '- `data/files.jsonl`: the list of files, empty: this export holds no files.',
        '',
        'Data files are JSON Lines: one JSON object per line. A `.csv` file opens in a spreadsheet. Rows refer to each other, and to the channels and people in `manifest.json`, by id.',
        '',
      ].join('\n'),
    );
  });

  it('says when it holds part of its scope, comes in volumes, or left something out', () => {
    const text = bundleReadme(
      manifest({
        scope: { entityType: 'project', id: 'p1', name: 'Website', subset: { kind: 'filtered', entityType: 'task' } },
        channels: [
          { entityType: 'project', id: 'p1', name: 'Website', parentId: null },
          { entityType: 'project', id: 'p2', name: null, parentId: 'o1' },
          { entityType: 'project', id: 'p3', name: null, parentId: 'o1' },
        ],
        sections: [
          { entityType: 'task', version: 1, count: 5, data: ['data/task-1.jsonl', 'data/task-2.jsonl'], table: 'tasks.csv', failedRows: 2 },
          { entityType: 'label', version: 1, count: 4, data: ['data/label.jsonl'], failedRows: 1 },
        ],
        skipped: [{ entityType: 'attachment', reason: 'forbidden' }],
        filesLeftOut: 1,
        fileCount: 2,
        volumeCount: 3,
      }),
      [
        { path: 'files/a.png', attachmentId: 'a' },
        { path: 'files/b.png', attachmentId: 'b' },
      ],
    );
    expect(text).toContain('This is a filtered view: of the task rows it holds only those a filter showed.');
    expect(text).toContain('- `data/task-1.jsonl` to `data/task-2.jsonl`: 5 task rows, in 2 parts to read in order.');
    expect(text).toContain('- `files/`: 2 files.\n- `data/files.jsonl`: ');
    expect(text).toContain('## Volumes\n\nThis export comes in 3 zips. Unpack them all into one folder.');
    expect(text).toContain(
      [
        '## Left out',
        '',
        '- No attachment rows: the server refused to read them.',
        '- 2 projects could not be read: the manifest lists each by id, without a name, and the data holds no row of it.',
        '- 2 task rows could not be read in full. For each, the data line may hold the row as stored, and its document or spreadsheet row may be missing.',
        '- 1 label row could not be read in full. For each, the data line may hold the row as stored, and its document may be missing.',
      ].join('\n'),
    );
    expect(text).toContain('- Files that rows name and this export lacks: 1, such as one not uploaded yet.');
  });

  it.each([
    [{ kind: 'selection' as const, entityType: 'task' }, 'This is a selection: of the task rows it holds only those that were selected.'],
    [{ kind: 'selection' as const }, 'This is a selection: it holds only part of the rows.'],
    [{ kind: 'filtered' as const }, 'This is a filtered view: it holds only part of the rows.'],
  ])('names the rows a subset %j narrows, and no others', (subset, sentence) => {
    expect(bundleReadme(manifest({ scope: { entityType: 'project', id: 'p1', name: 'Website', subset } }), entries)).toContain(sentence);
  });

  it('lists a table in a folder once, and counts the other files at the top', () => {
    const text = bundleReadme(
      manifest({ sections: [{ entityType: 'task', version: 1, count: 1, data: ['data/task.jsonl'], table: 'tables/tasks.csv' }] }),
      [
        { path: 'data/task.jsonl', text: '' },
        { path: 'tables/tasks.csv', text: '' },
        { path: 'notes.md', text: '' },
        { path: 'licence.txt', text: '' },
      ],
    );
    expect(text).toContain('- `tables/tasks.csv`: the task rows as a spreadsheet.');
    expect(text).not.toContain('`tables/`');
    expect(text).toContain('- 2 other files at the top of the zip.');
  });

  it('writes a name as plain text, on one line', () => {
    const scope = { entityType: 'project', id: 'p1', name: '# <img src=x onerror=alert(1)>\n[x](javascript:alert(1))' };
    expect(bundleReadme(manifest({ scope }), []).split('\n')[0]).toBe('# \\# \\<img src=x onerror=alert(1)> \\[x\\](javascript:alert(1))');
  });

  it('drops the controls that show a name as other text, and names the scope by its id when nothing is left', () => {
    const reversed = bundleReadme(manifest({ scope: { entityType: 'project', id: 'p1', name: 'Invoice \u202Egpj.exe' } }), []);
    expect(reversed.split('\n')[0]).toBe('# Invoice gpj.exe');
    const empty = bundleReadme(manifest({ scope: { entityType: 'project', id: 'p1', name: ' \n\t \u202E' } }), []);
    expect(empty.split('\n')[0]).toBe('# project p1');
    expect(empty).toContain('an export of the project p1 from Acme');
  });

  it('says when it holds the data alone, and names a channel section as it names a product one', () => {
    const text = bundleReadme(
      manifest({
        dataOnly: true,
        sections: [
          { entityType: 'project', version: 1, count: 3, data: ['data/project.jsonl'], table: 'projects.csv' },
          { entityType: 'task', version: 1, count: 2, data: ['data/task.jsonl'], table: 'tasks.csv', failedRows: 1 },
        ],
      }),
      [],
    );
    expect(text).toContain('It holds the data alone: the records and the spreadsheets, without documents or files.');
    expect(text).toContain('For each, the data line may hold the row as stored, and its spreadsheet row may be missing.');
    expect(
      bundleReadme(
        manifest({ dataOnly: true, sections: [{ entityType: 'label', version: 1, count: 1, data: ['data/label.jsonl'], failedRows: 1 }] }),
        [],
      ),
    ).toContain('It holds the data alone: the records, without documents or files.');
    expect(text).toContain('- `projects.csv`: the project rows as a spreadsheet.\n- `data/project.jsonl`: 3 project rows.\n- `tasks.csv`');
    expect(text).not.toContain('Markdown document');
  });

  it('writes a moment it cannot read as given', () => {
    expect(bundleReadme(manifest({ createdAt: 'yesterday' }), [])).toContain('from Acme, made on yesterday.');
  });

  // An app's table writer can put every table in one workbook: the readme names it once, and the kind of file it is
  it('names a file several sections share once, at the first of them, with the sheet of each', () => {
    const text = bundleReadme(
      manifest({
        sections: [
          { entityType: 'project', version: 1, count: 3, data: ['data/project.jsonl'], table: 'tables.txt', sheet: 'projects' },
          { entityType: 'task', version: 1, count: 2, data: ['data/task.jsonl'], table: 'tables.txt', sheet: 'tasks' },
          { entityType: 'label', version: 1, count: 1, data: ['data/label.jsonl'] },
        ],
      }),
      [],
    );
    expect(text).toContain(
      [
        '- `tables.txt`: a spreadsheet with a sheet for each: the project rows in `projects`, the task rows in `tasks`.',
        '- `data/project.jsonl`: 3 project rows.',
        '- `data/task.jsonl`: 2 task rows.',
        '- `data/label.jsonl`: 1 label row.',
      ].join('\n'),
    );
  });

  it('says a file opens in a spreadsheet only for a kind a spreadsheet opens', () => {
    const notes = (...tables: string[]) =>
      bundleReadme(
        manifest({
          sections: tables.map((table, index) => ({ entityType: `type${index}`, version: 1, count: 1, data: [`data/${index}.jsonl`], table })),
        }),
        [],
      )
        .split('\n')
        .filter((line) => line.includes('opens in a spreadsheet'));
    expect(notes('tasks.csv', 'labels.TSV')).toEqual([expect.stringContaining('A `.csv` or `.tsv` file opens in a spreadsheet.')]);
    expect(notes('README (2).md', 'tables.txt')).toEqual([]);
  });
});
