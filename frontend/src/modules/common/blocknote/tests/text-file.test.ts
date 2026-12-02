// @vitest-environment jsdom
import { fileKindOf, splitFileName, textFileTypeOf } from 'shared/utils/file-kind';
import { describe, expect, it, vi } from 'vitest';
import { getFileKind, isTextFile } from '~/modules/attachment/file-placeholder';
import { codeBlockLanguage, extensionLanguage, languageExtension, supportedLanguage } from '~/modules/common/blocknote/helpers/code-language';
import { fromCsv, toCsv } from '~/modules/common/blocknote/helpers/csv';
import { classifyPaste } from '~/modules/common/blocknote/helpers/pasted-text';
import {
  excerptOf,
  formattedTextHeader,
  nameFromContent,
  pastedFile,
  putInLimits,
  type TextFormat,
  textFormatOf,
  withinPutInLimits,
} from '~/modules/common/blocknote/helpers/text-file';

// biome-ignore format: one case a line reads as a table
const csvCases: [string, string[][], string][] = [
  ['plain fields', [['Name', 'Owner'], ['Web', 'Ana']], 'Name,Owner\nWeb,Ana'],
  ['a comma', [['a, b', 'c']], '"a, b",c'],
  ['a quote', [['say "hi"', 'x']], '"say ""hi""",x'],
  ['a line break', [['one\ntwo', 'x']], '"one\ntwo",x'],
  ['empty fields', [['', 'x', '']], ',x,'],
  ['semicolons in a header', [['Owner; backup; lead', 'Note'], ['Ana', 'n0']], '"Owner; backup; lead",Note\nAna,n0'],
  ['a tab', [['a\tb', 'c'], ['d', 'e']], '"a\tb",c\nd,e'],
  ['leading and trailing spaces', [[' a ', '  b'], ['c ', ' d']], ' a ,  b\nc , d'],
  ['an empty first cell', [['', 'b'], ['c', 'd']], ',b\nc,d'],
  ['a cell that is only a quote', [['"', 'x'], ['y', '"']], '"""",x\ny,""""'],
  ['one column with an empty row', [['a'], [''], ['b']], 'a\n""\nb'],
  ['one column ending in an empty row', [['a'], ['']], 'a\n""'],
  ['one column whose first cell reads as a separator line', [['sep=|'], ['a']], '"sep=|"\na'],
  ['a header that reads as a separator line', [['SEP=', ''], ['a', 'b']], '"SEP=",\na,b'],
  ['sep= as data in the first line', [['sep=|', 'b']], 'sep=|,b'],
  ['a first cell starting with a byte order mark', [['\uFEFFa', 'b'], ['c', 'd']], '"\uFEFFa",b\nc,d'],
  ['a byte order mark before a separator line', [['\uFEFFsep=|'], ['a']], '"\uFEFFsep=|"\na'],
  ['a first cell that is a byte order mark', [['\uFEFF'], ['']], '"\uFEFF"\n""'],
];

describe('CSV', () => {
  it('must not build a grid past the cell budget: 1,000 columns by 1,000 rows in 3 KB', () => {
    const crafted = `${','.repeat(999)}\n${'x\n'.repeat(1000)}`;
    const start = performance.now();
    expect(fromCsv(crafted, { maxCells: 1000 })).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(50);
    expect(fromCsv('a,b\nc,d', { maxCells: 4 })).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(fromCsv('a,b\nc,d\ne,f', { maxCells: 4 })).toBeUndefined();
  });

  it.each(csvCases)('writes and reads back %s', (_name, rows, csv) => {
    expect(toCsv(rows)).toBe(csv);
    expect(fromCsv(csv)).toEqual(rows);
  });

  // biome-ignore format: one case a line reads as a table
  it.each([
    ['CRLF line ends and a closing line end', 'a,b\r\nc,d\r\n', [['a', 'b'], ['c', 'd']]],
    ['a byte order mark', '\uFEFFa,b', [['a', 'b']]],
    ['semicolons, as a spreadsheet with a decimal comma saves', 'Item;Price\na;1,5\nb;2,0', [['Item', 'Price'], ['a', '1,5'], ['b', '2,0']]],
    ['tabs', 'a\tb\nc\td', [['a', 'b'], ['c', 'd']]],
    ['a quoted delimiter in the first line', '"a;b",c', [['a;b', 'c']]],
    ['short rows, padded', 'a,b,c\nd', [['a', 'b', 'c'], ['d', '', '']]],
    ['blank lines, skipped', 'a,b\n\nc,d', [['a', 'b'], ['c', 'd']]],
    ['a blank line in one column, skipped', 'a\n\nb', [['a'], ['b']]],
    ['an Excel line naming the delimiter', 'sep=;\nName;Value\na;1,5', [['Name', 'Value'], ['a', '1,5']]],
    ['an Excel line naming a tab, after a byte order mark', '\uFEFFsep=\t\r\na\tb', [['a', 'b']]],
    ['sep= in a cell of the first line', 'sep=;x,y', [['sep=;x', 'y']]],
    ['nothing', '', []],
  ])('reads %s', (_name, csv, rows) => {
    expect(fromCsv(csv)).toEqual(rows);
  });
});

describe('what "Put in" and a failed paste put in', () => {
  type Blocks = NonNullable<ReturnType<Parameters<typeof withinPutInLimits>[1]>>;
  type Cell = { type: 'tableCell'; content: string; props: { colspan: number; rowspan: number } };
  const paragraphs = (count: number): Blocks => Array.from({ length: count }, () => ({ type: 'paragraph' }));
  const table = (rows: number, columns: number): Blocks => [
    { type: 'table', content: { type: 'tableContent', rows: Array.from({ length: rows }, () => ({ cells: Array<string>(columns).fill('') })) } },
  ];
  const tableOf = (rows: Cell[][]): Blocks => [{ type: 'table', content: { type: 'tableContent', rows: rows.map((cells) => ({ cells })) } }];
  const cell = (colspan = 1, rowspan = 1): Cell => ({ type: 'tableCell', content: 'x', props: { colspan, rowspan } });
  const row = (length: number) => Array.from({ length }, () => cell());
  const rows = (count: number, length: number) => Array.from({ length: count }, () => row(length));
  // Short rows the editor fills up to the widest one
  const ragged = (width: number, count: number) => tableOf([[cell(width)], ...rows(count, 1)]);
  const { bytes, blocks, cells } = putInLimits;

  // biome-ignore format: one case a line reads as a table
  it.each([
    ['content at the byte limit', bytes, paragraphs(1), true],
    ['content a byte past it', bytes + 1, paragraphs(1), false],
    ['blocks at the block limit', 1, paragraphs(blocks), true],
    ['a block past it', 1, paragraphs(blocks + 1), false],
    ['nested blocks past it', 1, [{ type: 'bulletListItem', children: paragraphs(blocks) }], false],
    ['a table at the cell limit', 1, table(cells / 10, 10), true],
    ['a table a cell past it', 1, [...table(cells / 10, 10), ...table(1, 1)], false],
    ['a nested table past it', 1, [{ type: 'paragraph', children: table(1, cells + 1) }], false],
    ['41 cells, a column span of 25 over 40 rows: filled to the cell limit', 1, ragged(25, 39), true],
    ['42 cells, the same over 41 rows: filled past it', 1, ragged(25, 40), false],
    ['62 cells, a first row of 31 over 32 rows: filled to 992', 1, tableOf([row(31), ...rows(31, 1)]), true],
    ['666 cells, 2 a row beside a row span: 3 wide over 333 rows', 1, tableOf([[cell(1, 400), cell()], ...rows(332, 2)]), true],
    ['the same over 334 rows', 1, tableOf([[cell(1, 400), cell()], ...rows(333, 2)]), false],
    ['a row span of a million past the last of 3 rows', 1, tableOf([[cell(500, 1_000_000)], row(1), row(1)]), false],
    ['a span the table cannot count by', 1, tableOf([[cell(0), cell()]]), false],
    ['two such spans over the rows below, which summed to no number', 1, tableOf([[cell(0, 2)], [cell(0, 2)], row(1)]), false],
    ['a row span the table cannot count by', 1, tableOf([[cell(1, 0)], row(1)]), false],
  ] as [string, number, Blocks, boolean][])('%s', (_name, size, parsed, fits) => {
    expect(withinPutInLimits('x'.repeat(size), () => parsed)?.length).toBe(fits ? parsed.length : undefined);
  });

  it('must not parse content past the byte limit', () => {
    const parse = vi.fn(() => paragraphs(1));
    expect(withinPutInLimits('x'.repeat(bytes + 1), parse)).toBeUndefined();
    expect(parse).not.toHaveBeenCalled();
  });
});

describe('the name content gives its file', () => {
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['an exported const', { type: 'code', language: 'typescript', text: '// util\nexport const countRenderedLines = (text: string) => 1;' }, 'countRenderedLines'],
    ['a default async function', { type: 'code', language: 'javascript', text: 'export default async function load() {}' }, 'load'],
    ['an interface', { type: 'code', language: 'typescript', text: 'import x from "y";\n\ninterface BoardDefaults {\n}' }, 'BoardDefaults'],
    ['a Python function', { type: 'code', language: 'python', text: 'import os\n\ndef main():\n    pass' }, 'main'],
    ['an HTML title', { type: 'code', language: 'html', text: '<html><head><title>Q3 <b>plan</b></title></head></html>' }, 'Q3 plan'],
    ['an HTML title with entities', { type: 'code', language: 'html', text: '<title>Q&amp;A &lt;draft&gt;</title>' }, 'Q&A draft'],
    ['code that declares nothing', { type: 'code', language: 'typescript', text: 'foo(bar);\nbaz();' }, undefined],
    ['JSON', { type: 'code', language: 'json', text: '{ "const": "x" }' }, undefined],
    ['a Markdown heading', { type: 'markdown', text: 'Intro\n\n## Release notes **0.5.5** ##\n\n# Later' }, 'Release notes 0.5.5'],
    ['a setext heading', { type: 'markdown', text: 'Q3 planning notes\n=================\n\nBody' }, 'Q3 planning notes'],
    ['a heading with a link and reserved characters', { type: 'markdown', text: '# Fix [a/b: c?](https://x.y) in `src/x.ts`' }, 'Fix a b c in src x.ts'],
    ['a long heading, cut at a word', { type: 'markdown', text: `# ${'word '.repeat(20)}` }, 'word word word word word word word word word word word word'],
    ['snake case, kept', { type: 'markdown', text: '# my_var_name' }, 'my_var_name'],
    ['a heading that hides its end behind a bidi control', { type: 'markdown', text: '# invoice\u202Egnp.exe' }, 'invoicegnp.exe'],
    ['a heading of leading dots', { type: 'markdown', text: '# ...hidden' }, 'hidden'],
    ['Markdown without a heading', { type: 'markdown', text: '- a\n- b' }, undefined],
    ['plain text', { type: 'text', text: '# not read' }, undefined],
  ] as [string, Parameters<typeof nameFromContent>[0], string | undefined][])('%s', (_name, content, name) => {
    expect(nameFromContent(content)).toBe(name);
  });
});

describe('the format of a text file', () => {
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['TypeScript typed as a video', 'countRenderedLines.ts', 'video/mp2t', { type: 'code', language: 'typescript' }],
    ['TSX without a type', 'card.tsx', '', { type: 'code', language: 'typescript' }],
    ['JSON with comments', 'settings.jsonc', '', { type: 'code', language: 'jsonc' }],
    ['JSON by type alone', 'data', 'application/json', { type: 'code', language: 'json' }],
    ['HTML', 'page.html', 'text/html', { type: 'code', language: 'html' }],
    ['Markdown without a type', 'Release notes.md', '', { type: 'markdown' }],
    ['CSV', 'Pasted table.csv', 'text/csv', { type: 'table' }],
    ['TSV', 'export.tsv', '', { type: 'table' }],
    ['plain text', 'Pasted text.txt', 'text/plain', { type: 'text' }],
    ['text without an extension', 'notes', 'text/plain', { type: 'text' }],
    ['Python, by its VS Code id', 'main.py', 'text/x-python', { type: 'code', language: 'python' }],
    ['a shell script, typed by nothing', 'deploy.sh', '', { type: 'code', language: 'shellscript' }],
    ['a Dockerfile', 'Pasted code.dockerfile', 'text/plain', { type: 'code', language: 'dockerfile' }],
    ['a language the table does not know, by its own extension', 'Pasted code.elixir', 'text/plain', { type: 'code', language: 'elixir' }],
    ['a log, kept as it is', 'server.log', 'text/plain', { type: 'code', language: 'log' }],
    ['an image', 'shot.png', 'image/png', undefined],
    ['a video', 'clip.mp4', 'video/mp4', undefined],
    ['a PDF', 'report.pdf', 'application/pdf', undefined],
  ] as [string, string, string, TextFormat | undefined][])('%s', (_name, name, mimeType, format) => {
    expect(textFormatOf(name, mimeType)).toEqual(format);
  });
});

describe('the excerpt of a file of formatted text', () => {
  // A cut inside an item's tag kept the item, closed again with nothing in it: an empty bullet ended the preview
  it('must not end the excerpt of a long first element with an empty element where it is cut', () => {
    const items = Array.from({ length: 12 }, (_, item) => `<li><p>Item ${item} of the list</p></li>`).join('');
    const excerpt = excerptOf(`${formattedTextHeader}\n<ul>${items}</ul>\n`, { type: 'code', language: 'html' });
    const { body } = new DOMParser().parseFromString(excerpt, 'text/html');
    expect([
      body.querySelectorAll('li').length > 5,
      [...body.querySelectorAll('li, p')].filter((element) => !element.textContent?.trim()).length,
    ]).toEqual([true, 0]);
  });

  // The cut's clean-up of empty elements took every line break of the cut element, which holds no text: Slack's lines ran together
  it('must not run the lines of a cut first element together: its line breaks stay', () => {
    const lines = Array.from({ length: 30 }, (_, line) => `Line ${line} of the chat`).join('<br>');
    const excerpt = excerptOf(`${formattedTextHeader}\n<p>${lines}</p>\n`, { type: 'code', language: 'html' });
    expect([(excerpt.match(/<br>/g)?.length ?? 0) > 5, excerpt.includes('Line 0 of the chat<br>Line 1')]).toEqual([true, true]);
  });

  // A cut between the two halves of a character left half of it, which no text holds, in the stored excerpt
  it('must not cut a character in two in the excerpt of a long first element', () => {
    const excerpt = excerptOf(`${formattedTextHeader}\n<p>${'🎉'.repeat(300)}</p>\n`, { type: 'code', language: 'html' });
    expect([excerpt.includes('🎉'), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(excerpt)]).toEqual([true, false]);
  });

  // An `.html` anyone may upload kept script and style text in the excerpt the description stores, and bare text kept none
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['script, style and a template', '<script>steal()</script><style>p{color:red}</style><template><p>t</p></template><title>title</title><p>Real text</p>', 'Real text', /steal|color:red|<template|title/],
    ['bare text', 'Just some words a person wrote', 'Just some words a person wrote', /<script/],
  ])('must keep in the excerpt of an .html what it shows and nothing else: %s', (_name, body, kept, left) => {
    const excerpt = excerptOf(`${formattedTextHeader}\n${body}\n`, { type: 'code', language: 'html' });
    expect([excerpt.includes(kept), left.test(excerpt)]).toEqual([true, false]);
  });
});

describe('a file name split', () => {
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['two extensions', 'notes.tar.gz', 'notes.tar', 'gz'],
    ['a leading dot alone', '.env', '.env', ''],
    ['a trailing dot', 'name.', 'name', ''],
    ['no dot', 'noext', 'noext', ''],
    ['capitals', 'A.TXT', 'A', 'txt'],
    ['nothing', '', '', ''],
  ])('%s', (_case, name, base, extension) => {
    expect(splitFileName(name)).toEqual({ base, extension });
  });
});

describe('names a document or a clipboard brings', () => {
  // A file name, a VS Code mode or a stored language is anyone's text
  it.each(Object.getOwnPropertyNames(Object.prototype))('must not read Object.prototype via %s as an extension or a language id', (id) => {
    const name = `notes.${id}`;
    const lower = id.toLowerCase();
    expect(textFileTypeOf(name)).toBeUndefined();
    expect(fileKindOf('text/plain', name)).toBe('text');
    expect(fileKindOf(undefined, name)).toBe('file');
    expect(isTextFile('application/octet-stream', name)).toBe(false);
    expect(getFileKind('', name)).toBe(getFileKind('', 'notes.unknown'));
    expect(textFormatOf(name, 'text/plain')).toEqual({ type: 'code', language: lower });

    expect(supportedLanguage(id)).toBe('text');
    expect(codeBlockLanguage(id)).toBe(lower);
    expect(extensionLanguage(id)).toBe(lower);
    expect(languageExtension(id)).toMatch(/^[a-z0-9]+$/);

    const clipboard = new Map([
      ['text/plain', 'a\nb'],
      ['vscode-editor-data', JSON.stringify({ mode: id })],
    ]);
    expect(classifyPaste({ types: [...clipboard.keys()], getData: (type) => clipboard.get(type) ?? '' })).toEqual({
      type: 'code',
      text: 'a\nb',
      language: lower,
    });
    const file = pastedFile({ type: 'code', text: 'a\nb', language: id });
    expect(file.name).toMatch(/^[^.]*\.[a-z0-9]+$/);
    expect(file.type).toBe('text/plain');
  });
});
