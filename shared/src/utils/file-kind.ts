/** The kinds a file's content type sorts it into: each has its icon and word in the app and its link preview image. */
export const fileKindNames = [
  'spreadsheet',
  'presentation',
  'archive',
  'image',
  'video',
  'audio',
  'json',
  'pdf',
  'document',
  'text',
  'file',
] as const;

export type FileKindName = (typeof fileKindNames)[number];

/** The first match wins, so every family comes before the document catch-all (`vnd`, `text`). */
const kindMatches: [FileKindName, string[]][] = [
  ['spreadsheet', ['spreadsheet', 'excel', 'csv']],
  ['presentation', ['presentation', 'powerpoint']],
  ['archive', ['zip', 'rar']],
  ['image', ['image']],
  ['video', ['video']],
  ['audio', ['audio']],
  ['json', ['json']],
  ['pdf', ['pdf']],
  ['document', ['msword', 'vnd']],
  ['text', ['text']],
];

/** Code languages without a code block grammar, by VS Code language id: the name a file of one shows, and its extensions, of which a new file takes the first. */
export const codeLanguages: Record<string, { name: string; extensions: [string, ...string[]] }> = {
  bat: { name: 'Batch', extensions: ['bat'] },
  c: { name: 'C', extensions: ['c'] },
  cpp: { name: 'C++', extensions: ['cpp'] },
  csharp: { name: 'C#', extensions: ['cs'] },
  css: { name: 'CSS', extensions: ['css'] },
  dart: { name: 'Dart', extensions: ['dart'] },
  diff: { name: 'Diff', extensions: ['diff'] },
  dockerfile: { name: 'Dockerfile', extensions: ['dockerfile'] },
  dotenv: { name: 'Dotenv', extensions: ['env'] },
  go: { name: 'Go', extensions: ['go'] },
  graphql: { name: 'GraphQL', extensions: ['graphql'] },
  ini: { name: 'Ini', extensions: ['ini'] },
  java: { name: 'Java', extensions: ['java'] },
  kotlin: { name: 'Kotlin', extensions: ['kt'] },
  less: { name: 'Less', extensions: ['less'] },
  lua: { name: 'Lua', extensions: ['lua'] },
  makefile: { name: 'Makefile', extensions: ['mk'] },
  perl: { name: 'Perl', extensions: ['pl'] },
  php: { name: 'PHP', extensions: ['php'] },
  powershell: { name: 'PowerShell', extensions: ['ps1'] },
  properties: { name: 'Properties', extensions: ['properties'] },
  python: { name: 'Python', extensions: ['py'] },
  r: { name: 'R', extensions: ['r'] },
  ruby: { name: 'Ruby', extensions: ['rb'] },
  rust: { name: 'Rust', extensions: ['rs'] },
  scss: { name: 'SCSS', extensions: ['scss'] },
  shellscript: { name: 'Shell Script', extensions: ['sh'] },
  sql: { name: 'SQL', extensions: ['sql'] },
  svelte: { name: 'Svelte', extensions: ['svelte'] },
  swift: { name: 'Swift', extensions: ['swift'] },
  toml: { name: 'TOML', extensions: ['toml'] },
  vue: { name: 'Vue', extensions: ['vue'] },
  xml: { name: 'XML', extensions: ['xml'] },
  yaml: { name: 'YAML', extensions: ['yaml', 'yml'] },
};

/** A file name's base and its extension, lowercased and without its dot; a name whose only dot leads it has none (`.env`). */
export const splitFileName = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { base: name.slice(0, dot), extension: name.slice(dot + 1).toLowerCase() } : { base: name, extension: '' };
};

// A browser types some text formats by guess or not at all (`.ts` as an MPEG video, `.md` as nothing): their name decides first.
const textFileTypes: Record<string, string> = {
  // First, as an entry below gives some code a content type of its own (css, xml)
  ...Object.fromEntries(Object.values(codeLanguages).flatMap(({ extensions }) => extensions.map((extension) => [extension, 'text/plain']))),
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  jsonc: 'application/jsonc',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  js: 'text/javascript',
  jsx: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  xml: 'text/xml',
};

/** The content type a file name's extension gives a text format; undefined for any other name. */
export const textFileTypeOf = (name?: string | null): string | undefined => {
  const { extension } = splitFileName(name ?? '');
  return Object.hasOwn(textFileTypes, extension) ? textFileTypes[extension] : undefined;
};

/** The kind of a file by its content type, or by its name for a text format; `file` for an unknown or absent one. */
export const fileKindOf = (contentType?: string | null, name?: string | null): FileKindName => {
  const type = textFileTypeOf(name) ?? contentType;
  return (type && kindMatches.find(([, match]) => match.some((part) => type.includes(part)))?.[0]) || 'file';
};
