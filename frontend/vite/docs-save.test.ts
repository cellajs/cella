// review:unreviewed

import { describe, expect, it } from 'vitest';
import type { DocBlock, DocList, EditTarget, InlineText, SaveRequest } from '../src/modules/page/inline-editor/doc-blocks.ts';
import { readBlocks } from './docs-markdown.ts';
import { saveEdit as saveEditWithLinks, undoEdit } from './docs-save.ts';

const file = 'cella/docs/EXAMPLE.md';

const source = `# Title

First paragraph with \`code\` and _stress_.

## Steps
Text right below its heading.

- one
- two, see [the guide](./GUIDE.md#steps)
- three

1. Open https://example.com first
2. Then close it

| Name | Use |
| ---- | --- |
| a    | \`x \\| y\` |
| b    |  |

Last paragraph.
`;

const saveEdit = (current: string, request: SaveRequest) => saveEditWithLinks(current, request, (anchor) => [`link to ${anchor}`]);

const plain = (text: string): InlineText[] => [{ text, marks: [], link: null }];
const paragraph = (text: string): DocBlock => ({ type: 'paragraph', text: plain(text) });

/** The edit target of the block whose source is `text`. */
function targetOf(text: string, base = source): EditTarget {
  const start = base.indexOf(text);
  if (start === -1) throw new Error(`Not in the source: ${text}`);
  return { file, base, start, end: start + text.length };
}

const bullets = '- one\n- two, see [the guide](./GUIDE.md#steps)\n- three';
const list = () => (readBlocks(file, bullets, false) as [DocList])[0];
const item = (text: string) => ({ text: plain(text), lists: [] });

function saved(target: EditTarget, content: DocBlock[], current = source): string {
  const { response, next } = saveEdit(current, { target, content });
  if (response.status !== 'saved' || next === undefined) throw new Error(`Not saved: ${response.status}`);
  return next;
}

describe('an edit without other changes', () => {
  const first = 'First paragraph with `code` and _stress_.';

  it.each<[string, EditTarget, DocBlock[], string, string]>([
    ['rewrites a paragraph', targetOf(first), [paragraph('New text.')], first, 'New text.'],
    ['splits a paragraph', targetOf(first), [paragraph('One.'), paragraph('Two.')], first, 'One.\n\nTwo.'],
    ['removes a paragraph and its blank line', targetOf(first), [], `${first}\n\n`, ''],
    ['removes the last block', targetOf('Last paragraph.'), [paragraph('  ')], '\n\nLast paragraph.\n', '\n'],
    ['escapes typed Markdown', targetOf(first), [paragraph('2 * 3 * 4 <b>')], first, '2 \\* 3 \\* 4 \\<b>'],
    [
      'keeps text below a heading apart',
      targetOf('## Steps'),
      [{ type: 'heading', depth: 2, text: plain('Steps') }, paragraph('New.')],
      '## Steps\n',
      '## Steps\n\nNew.\n\n',
    ],
    ['adds an item', targetOf(bullets), [{ ...list(), items: [...list().items, item('four')] }], bullets, `${bullets}\n- four`],
    ['removes an item', targetOf(bullets), [{ ...list(), items: list().items.slice(1) }], '- one\n', ''],
    [
      'fills an empty cell',
      { ...targetOf('| b    | '), start: source.indexOf('| b    | ') + 9 },
      [{ type: 'cell', text: plain('a | b') }],
      '| b    |  |',
      '| b    | a \\| b |',
    ],
  ])('%s', (_name, target, blocks, from, to) => {
    expect(saved(target, blocks)).toBe(source.replace(from, () => to));
  });

  it('renumbers a numbered list and leaves a bare URL bare', () => {
    const numbered = '1. Open https://example.com first\n2. Then close it';
    const [block] = readBlocks(file, numbered, false) as [DocList];
    const next = saved(targetOf(numbered), [{ ...block, items: [item('Start'), ...block.items] }]);
    expect(next).toContain('1. Start\n2. Open https://example.com first\n3. Then close it');
  });

  it('moves a mark off the space at its edge', () => {
    const texts: InlineText[] = [
      { text: 'bold ', marks: ['strong'], link: null },
      { text: 'text', marks: [], link: null },
    ];
    expect(saved(targetOf(first), [{ type: 'paragraph', text: texts }])).toContain('\n**bold** text\n');
  });

  it('names the links to a renamed heading, and none when the headings stay', () => {
    const renamed = saveEdit(source, { target: targetOf('## Steps'), content: [{ type: 'heading', depth: 2, text: plain('Stages') }] });
    const kept = saveEdit(source, { target: targetOf(first), content: [paragraph('New.')] });
    expect([renamed.response, kept.response]).toMatchObject([{ brokenLinks: ['link to steps'] }, { brokenLinks: [] }]);
  });

  it.each([
    ['1) one\n2) two', '1) one\n2) two\n3) new'],
    ['1. one\n1. two', '1. one\n1. two\n1. new'],
  ])('keeps the numbers of %j as the author wrote them', (from, to) => {
    const [block] = readBlocks(file, from, false) as [DocList];
    expect(saved(targetOf(from, from), [{ ...block, items: [...block.items, item('new')] }], from)).toBe(to);
  });

  it.each([
    ['See https://example.com/a_b-c, or mail me@example.com.'],
    ['Open www.example.com (not http://localhost:3000/docs).'],
    ['Set snake_case for user@host.'],
  ])('writes %j as typed', (text) => {
    expect(saved(targetOf(first), [paragraph(text)])).toBe(source.replace(first, text));
    expect(readBlocks(file, text, false)).toEqual([paragraph(text)]);
  });
});

describe('lists that meet', () => {
  const between = 'Intro.\n\n- a\n- b\n\nMiddle.\n\n- c\n- d\n';

  it('become one list when the text between them is removed', () => {
    expect(saved(targetOf('Middle.', between), [], between)).toBe('Intro.\n\n- a\n- b\n- c\n- d\n');
  });

  it('are the list they were when the paragraph between them stays empty', () => {
    const items = list().items;
    const split: DocBlock[] = [{ ...list(), items: items.slice(0, 1) }, paragraph(''), { ...list(), items: items.slice(1) }];
    expect(saveEdit(source, { target: targetOf(bullets), content: split }).response.status).toBe('unchanged');
  });

  it('can go down to one item when blank lines were between the items', () => {
    const loose = '- a\n\n- b\n';
    const [block] = readBlocks(file, loose, false) as [DocList];
    expect(saved(targetOf('- a\n\n- b', loose), [{ ...block, items: block.items.slice(0, 1) }], loose)).toBe('- a\n');
  });

  it('keep the items below one that lost its text', () => {
    const nested = '- a\n  - x\n  - y\n- b\n';
    const [block] = readBlocks(file, nested, false) as [DocList];
    const items = [{ text: [], lists: block.items[0].lists }, block.items[1]];
    expect(saved(targetOf(nested.trim(), nested), [{ ...block, items }], nested)).toBe('- x\n- y\n- b\n');
  });
});

describe('an edit while someone else changed the file', () => {
  it('keeps both when the other change is in another paragraph, also right beside it', () => {
    const current = source.replace('Last paragraph.', 'Their last.').replace('_stress_.\n', '_stress_.\n\nTheir new one.\n');
    const next = saved(targetOf('First paragraph with `code` and _stress_.'), [paragraph('Mine.')], current);
    expect(next).toBe(current.replace('First paragraph with `code` and _stress_.', 'Mine.'));
  });

  it('keeps both when they changed another item or another cell of the row', () => {
    const items = list().items;
    const current = source.replace('- three', '- their three\n- their four').replace('| a    |', '| their a |');
    expect(saved(targetOf(bullets), [{ ...list(), items: [item('my one'), ...items.slice(1)] }], current)).toBe(current.replace('- one', '- my one'));
    expect(saved(targetOf('`x \\| y`'), [{ type: 'cell', text: plain('mine') }], current)).toBe(current.replace('`x \\| y`', 'mine'));
  });

  it('writes nothing when both changed the same paragraph, and picking mine then replaces theirs alone', () => {
    const first = 'First paragraph with `code` and _stress_.';
    const current = source.replace(first, 'Their paragraph.').replace('Last paragraph.', 'Their last.');
    const { response, next } = saveEdit(current, { target: targetOf(first), content: [paragraph('Mine.')] });
    expect(next).toBeUndefined();
    if (response.status !== 'conflict') throw new Error(response.status);
    expect([response.mine, response.theirs]).toEqual([[paragraph('Mine.')], { source: 'Their paragraph.', blocks: [paragraph('Their paragraph.')] }]);
    expect(saved(response.target, response.mine, current)).toBe(current.replace('Their paragraph.', 'Mine.'));
  });

  it('keeps their other items when I pick my list', () => {
    const items = list().items;
    const current = source.replace('- one', '- their one').replace('- three', '- their three');
    const { response } = saveEdit(current, { target: targetOf(bullets), content: [{ ...list(), items: [item('my one'), ...items.slice(1)] }] });
    if (response.status !== 'conflict') throw new Error(response.status);
    expect(saved(response.target, response.mine, current)).toBe(current.replace('- their one', '- my one'));
    expect(saveEdit(current, { target: response.target, content: response.theirs.blocks ?? [] }).response.status).toBe('unchanged');
  });

  it('asks when they removed the paragraph I changed, and can put mine back', () => {
    const first = 'First paragraph with `code` and _stress_.';
    const current = source.replace(`${first}\n\n`, '');
    const { response } = saveEdit(current, { target: targetOf(first), content: [paragraph('Mine.')] });
    if (response.status !== 'conflict') throw new Error(response.status);
    expect(response.theirs).toEqual({ source: '', blocks: [] });
    expect(saved(response.target, response.mine, current)).toBe(source.replace(first, 'Mine.'));
  });

  it('undoes a save and keeps what changed elsewhere since, but refuses when the same text changed', () => {
    const next = saved(targetOf('Last paragraph.'), [paragraph('New.')]);
    expect(undoEdit(next.replace('# Title', '# Their title'), source, next)).toBe(source.replace('# Title', '# Their title'));
    expect(() => undoEdit(next.replace('New.', 'Newer.'), source, next)).toThrow('changed after your save');
  });
});

it('keeps braces and tags of an MDX page as text', () => {
  const target = { file: 'frontend/src/content/docs/page.mdx', base: 'Old text.\n', start: 0, end: 9 };
  expect(saved(target, [paragraph('a {b} < c')], target.base)).toBe('a \\{b} \\< c\n');
});
