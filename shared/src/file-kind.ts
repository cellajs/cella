// review:reviewed by:flipvanhaaren (2026-12-12, 9250e2df)

/** Kinds a content type sorts a file into; each kind has an icon, a translation and a link preview image. */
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

/** The first kind with a part the content type holds wins: every family comes before the catch-alls `vnd` and `text`. */
export const fileKindMatches: [FileKindName, string[]][] = [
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

/** The content type of an attachment that holds a link and no file. */
export const linkContentType = 'application/internet-shortcut';

/** Kinds an attachment list filters on, in the order its search field offers them: the kind of the file a row holds, or a link. */
export const attachmentKinds = [
  'image',
  'video',
  'audio',
  'pdf',
  'document',
  'spreadsheet',
  'presentation',
  'text',
  'json',
  'archive',
  'link',
  'file',
] as const;

export type AttachmentKind = (typeof attachmentKinds)[number];

/** Code languages by VS Code language id; a new file of a language takes its first extension. */
export const codeLanguages: Record<string, { name: string; extensions: [string, ...string[]]; contentType?: string }> = {
  bat: { name: 'Batch', extensions: ['bat'] },
  c: { name: 'C', extensions: ['c'] },
  cpp: { name: 'C++', extensions: ['cpp'] },
  csharp: { name: 'C#', extensions: ['cs'] },
  css: { name: 'CSS', extensions: ['css'], contentType: 'text/css' },
  dart: { name: 'Dart', extensions: ['dart'] },
  diff: { name: 'Diff', extensions: ['diff'] },
  dockerfile: { name: 'Dockerfile', extensions: ['dockerfile'] },
  dotenv: { name: 'Dotenv', extensions: ['env'] },
  go: { name: 'Go', extensions: ['go'] },
  graphql: { name: 'GraphQL', extensions: ['graphql'] },
  html: { name: 'HTML', extensions: ['html', 'htm'], contentType: 'text/html' },
  ini: { name: 'Ini', extensions: ['ini'] },
  java: { name: 'Java', extensions: ['java'] },
  javascript: { name: 'JavaScript', extensions: ['js', 'jsx', 'mjs', 'cjs'], contentType: 'text/javascript' },
  json: { name: 'JSON', extensions: ['json'], contentType: 'application/json' },
  jsonc: { name: 'JSON with Comments', extensions: ['jsonc'], contentType: 'application/jsonc' },
  kotlin: { name: 'Kotlin', extensions: ['kt'] },
  less: { name: 'Less', extensions: ['less'] },
  lua: { name: 'Lua', extensions: ['lua'] },
  makefile: { name: 'Makefile', extensions: ['mk'] },
  markdown: { name: 'Markdown', extensions: ['md', 'markdown'], contentType: 'text/markdown' },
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
  text: { name: 'Plain Text', extensions: ['txt'] },
  toml: { name: 'TOML', extensions: ['toml'] },
  typescript: { name: 'TypeScript', extensions: ['ts', 'tsx'], contentType: 'text/typescript' },
  vue: { name: 'Vue', extensions: ['vue'] },
  xml: { name: 'XML', extensions: ['xml'], contentType: 'text/xml' },
  yaml: { name: 'YAML', extensions: ['yaml', 'yml'] },
};

/** A file name's base and lowercased extension, split at the last dot; `.env` has no extension. */
export const splitFileName = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { base: name.slice(0, dot), extension: name.slice(dot + 1).toLowerCase() } : { base: name, extension: '' };
};

/** Content types by file extension. A browser types some text formats wrong or not at all (`.ts` as MPEG video): the file name decides first. */
export const textFileTypes: Record<string, string> = {
  ...Object.fromEntries(
    Object.values(codeLanguages).flatMap(({ extensions, contentType = 'text/plain' }) => extensions.map((extension) => [extension, contentType])),
  ),
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
};

/** The content type a file name's extension gives a text format; undefined for any other name. */
export const textFileTypeOf = (name?: string | null): string | undefined => {
  const { extension } = splitFileName(name ?? '');
  return Object.hasOwn(textFileTypes, extension) ? textFileTypes[extension] : undefined;
};

/** A file's kind by its name for a text format, else by its content type; `file` when neither matches. */
export const fileKindOf = (contentType?: string | null, name?: string | null): FileKindName => {
  const type = textFileTypeOf(name) ?? contentType;
  return (type && fileKindMatches.find(([, match]) => match.some((part) => type.includes(part)))?.[0]) || 'file';
};

/** An attachment's kind: `link` by its content type, whatever its hostname ends in, else its file's kind. */
export const attachmentKindOf = (contentType: string, filename: string): AttachmentKind =>
  contentType === linkContentType ? 'link' : fileKindOf(contentType, filename);
