import { escapeMarkdownText } from './blocks-to-markdown.ts';
import { type BundleEntry, isFileEntry, withoutControls } from './entries.ts';
import { type BundleManifest, bundleManifestPath } from './manifest.ts';

/** Where `finishBundle` writes the bundle's readme, in volume 1 beside the manifest. */
export const bundleReadmePath = 'README.md';

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** A code span that holds any text, a backtick included. */
const code = (text: string) => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return longest ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
};

/** Stored text as plain Markdown on one line, without the controls that show it as other text. */
const plain = (text: string) => escapeMarkdownText(withoutControls(text.replace(/\s+/g, ' ')).trim());

const byName = <T>([a]: [string, T], [b]: [string, T]) => (a < b ? -1 : a > b ? 1 : 0);

const topFolder = (path: string) => path.slice(0, path.indexOf('/'));

/** The text entries no manifest field names: per top-level folder its documents, and a count of those at the top. */
const otherTexts = (manifest: BundleManifest, entries: readonly BundleEntry[]) => {
  const named = new Set([
    bundleManifestPath,
    bundleReadmePath,
    manifest.fileList,
    ...manifest.sections.flatMap(({ data, table }) => (table ? [...data, table] : data)),
  ]);
  const folders = new Map<string, { count: number; markdown: boolean }>();
  let atTop = 0;
  for (const entry of entries) {
    if (isFileEntry(entry) || named.has(entry.path)) continue;
    if (!entry.path.includes('/')) {
      atTop++;
      continue;
    }
    const folder = topFolder(entry.path);
    const held = folders.get(folder) ?? { count: 0, markdown: true };
    folders.set(folder, { count: held.count + 1, markdown: held.markdown && entry.path.endsWith('.md') });
  }
  return { folders: [...folders].sort(byName), atTop };
};

const fileFolders = (entries: readonly BundleEntry[]) => {
  const folders = new Map<string, number>();
  for (const entry of entries) {
    if (!isFileEntry(entry)) continue;
    const folder = entry.path.includes('/') ? `${topFolder(entry.path)}/` : '';
    folders.set(folder, (folders.get(folder) ?? 0) + 1);
  }
  return [...folders].sort(byName);
};

type TableHolder = { entityType: string; sheet?: string };

const tableHolders = (sections: BundleManifest['sections']) => {
  const holders = new Map<string, TableHolder[]>();
  for (const { entityType, table, sheet } of sections) if (table) holders.set(table, [...(holders.get(table) ?? []), { entityType, sheet }]);
  return holders;
};

const tableLine = (table: string, holders: readonly TableHolder[]) => {
  if (holders.length === 1) return `- ${code(table)}: the ${holders[0].entityType} rows as a spreadsheet.`;
  const sheets = holders.map(({ entityType, sheet }) => (sheet ? `the ${entityType} rows in ${code(sheet)}` : `the ${entityType} rows`));
  return `- ${code(table)}: a spreadsheet with a sheet for each: ${sheets.join(', ')}.`;
};

// The files a spreadsheet opens: a writer's file of another kind gets no such promise
const spreadsheetKinds = new Set(['.csv', '.tsv', '.ods', '.xls', '.xlsx']);

const spreadsheetExtensions = (sections: BundleManifest['sections']) => {
  const extensions = sections.flatMap(({ table }) => {
    const name = table?.slice(table.lastIndexOf('/') + 1) ?? '';
    const dot = name.lastIndexOf('.');
    const extension = dot > 0 ? name.slice(dot).toLowerCase() : '';
    return spreadsheetKinds.has(extension) ? [extension] : [];
  });
  return [...new Set(extensions)].sort();
};

// A file several sections share is named once, at the first of them
const sectionLines =
  (holders: Map<string, TableHolder[]>) =>
  ({ entityType, count, data, table }: BundleManifest['sections'][number]) => {
    const rows = counted(count, `${entityType} row`);
    const held = table ? holders.get(table) : undefined;
    const lines = table && held?.[0].entityType === entityType ? [tableLine(table, held)] : [];
    if (data.length === 0) lines.push(`- No ${entityType} rows.`);
    else if (data.length === 1) lines.push(`- ${code(data[0])}: ${rows}.`);
    else lines.push(`- ${code(data[0])} to ${code(data[data.length - 1])}: ${rows}, in ${data.length} parts to read in order.`);
    return lines;
  };

/** Per channel type, the channels the manifest lists without a name: an export that could not read them holds no row of them. */
const unreadChannels = (manifest: BundleManifest) => {
  const counts = new Map<string, number>();
  for (const { entityType, name } of manifest.channels) if (name === null) counts.set(entityType, (counts.get(entityType) ?? 0) + 1);
  return [...counts];
};

const failedParts = (manifest: BundleManifest, table: string | undefined) =>
  [!manifest.dataOnly && 'document', table && 'spreadsheet row'].filter(Boolean).join(' or ');

const leftOutLines = (manifest: BundleManifest) => [
  ...manifest.skipped.map(({ entityType, reason }) =>
    reason === 'forbidden'
      ? `- No ${entityType} rows: the server refused to read them.`
      : `- No ${entityType} rows: the app has no way to read all of them.`,
  ),
  ...unreadChannels(manifest).map(
    ([entityType, count]) =>
      `- ${counted(count, entityType)} could not be read: the manifest lists each by id, without a name, and the data holds no row of it.`,
  ),
  ...manifest.sections.flatMap(({ entityType, failedRows = 0, table }) => {
    if (failedRows === 0) return [];
    const parts = failedParts(manifest, table);
    return [
      `- ${counted(failedRows, `${entityType} row`)} could not be read in full. For each, the data line may hold the row as stored${parts ? `, and its ${parts} may be missing` : ''}.`,
    ];
  }),
  ...(manifest.filesLeftOut
    ? [`- Files that rows name and this export lacks: ${manifest.filesLeftOut}, such as one not uploaded yet. The documents show them by name.`]
    : []),
];

const madeAt = (createdAt: string) => {
  const moment = new Date(createdAt);
  if (Number.isNaN(moment.getTime())) return `made on ${plain(createdAt)}`;
  const [date, time] = moment.toISOString().split('T');
  return `made on ${date} at ${time.slice(0, 5)} UTC`;
};

const subsetSentence = (subset: BundleManifest['scope']['subset']) => {
  if (!subset) return null;
  const view = subset.kind === 'selection' ? 'This is a selection' : 'This is a filtered view';
  if (!subset.entityType) return `${view}: it holds only part of the rows.`;
  return `${view}: of the ${subset.entityType} rows it holds only those ${subset.kind === 'selection' ? 'that were selected' : 'a filter showed'}.`;
};

/** The bundle's README.md in plain English: what it holds and how to read it, for a person or an agent handed the zip. */
export function bundleReadme(manifest: BundleManifest, entries: readonly BundleEntry[]): string {
  const { scope, app, sections, fileList, fileCount, volumeCount } = manifest;
  const name = plain(scope.name);
  const { folders, atTop } = otherTexts(manifest, entries);

  const intro = [
    `This zip is an export of the ${scope.entityType} ${name || plain(scope.id)} from ${plain(app.name)}, ${madeAt(manifest.createdAt)}.`,
    'It holds what the account that made it could read.',
    subsetSentence(scope.subset),
    manifest.dataOnly &&
      (sections.some(({ table }) => table)
        ? 'It holds the data alone: the records and the spreadsheets, without documents or files.'
        : 'It holds the data alone: the records, without documents or files.'),
  ];

  const contents = [
    `- ${code(bundleManifestPath)}: what this export holds. It names the channels and people that rows refer to by id, and has one section per kind of row.`,
    ...sections.flatMap(sectionLines(tableHolders(sections))),
    ...folders.map(([folder, { count, markdown }]) => `- ${code(`${folder}/`)}: ${counted(count, markdown ? 'Markdown document' : 'document')}.`),
    ...(atTop > 0 ? [`- ${counted(atTop, 'other file')} at the top of the zip.`] : []),
    ...(fileCount > 0
      ? [
          ...fileFolders(entries).map(([folder, count]) => `- ${folder ? code(folder) : 'The top folder'}: ${counted(count, 'file')}.`),
          `- ${code(fileList)}: each file's path, the id of its attachment row and the zip it is in.`,
        ]
      : [`- ${code(fileList)}: the list of files, empty: this export holds no files.`]),
  ];

  const extensions = spreadsheetExtensions(sections);
  const notes = [
    'Data files are JSON Lines: one JSON object per line.',
    extensions.length > 0 && `A ${extensions.map(code).join(' or ')} file opens in a spreadsheet.`,
    `Rows refer to each other, and to the channels and people in ${code(bundleManifestPath)}, by id.`,
  ];

  const leftOut = leftOutLines(manifest);
  const blocks = [
    `# ${name || plain(`${scope.entityType} ${scope.id}`)}`,
    intro.filter(Boolean).join(' '),
    '## What is in this zip',
    contents.join('\n'),
    notes.filter(Boolean).join(' '),
    ...(volumeCount > 1
      ? ['## Volumes', `This export comes in ${volumeCount} zips. Unpack them all into one folder. ${code(fileList)} names the zip each file is in.`]
      : []),
    ...(leftOut.length > 0 ? ['## Left out', leftOut.join('\n')] : []),
  ];
  return `${blocks.join('\n\n')}\n`;
}
