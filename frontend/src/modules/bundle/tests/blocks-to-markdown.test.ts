// review:unreviewed

import type { DescriptionBlock } from 'shared/documents/text-from-block';
import { describe, expect, it } from 'vitest';
import { blocksToMarkdown } from '~/modules/bundle/helpers/blocks-to-markdown';

interface Inline {
  type: string;
  text?: string;
  styles?: Record<string, boolean>;
  href?: string;
  content?: Inline[];
  props?: Record<string, unknown>;
}

const t = (text: string, styles: Record<string, boolean> = {}): Inline => ({ type: 'text', text, styles });
const block = (type: string, content: Inline[] | undefined, props: Record<string, unknown> = {}, children: DescriptionBlock[] = []) =>
  ({ type, props, content, children }) as DescriptionBlock;
const p = (text: string, children: DescriptionBlock[] = []) => block('paragraph', [t(text)], {}, children);
const item = (type: string, text: string, children: DescriptionBlock[] = [], props: Record<string, unknown> = {}) =>
  block(type, [t(text)], props, children);

const cellOf = (...content: DescriptionBlock[]) => ({ type: 'blockTableCell', content });

const imageId = '3f2b1c4e-5d6a-4b7c-8d9e-0a1b2c3d4e5f';
const videoId = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const files: Record<string, string> = { [imageId]: 'files/cat.png', [videoId]: 'files/my clip.mp4' };
const resolveFile = (id: string) => files[id] ?? null;
const media = (type: string, id: string, name: string, caption = '') => block(type, undefined, { attachmentId: id, url: id, name, caption });

const rows: [string, DescriptionBlock[], string][] = [
  ['paragraph', [p('Hello')], 'Hello'],
  ['empty paragraph is a blank line', [p('a'), block('paragraph', []), p('b')], 'a\n\n\n\nb'],
  ['line break in a paragraph', [p('a\nb')], 'a\\\nb'],
  ['heading level', [block('heading', [t('Title')], { level: 3 })], '### Title'],
  ['bullets sit on adjacent lines', [item('bulletListItem', 'a'), item('bulletListItem', 'b')], '- a\n- b'],
  ['numbered run counts up', [item('numberedListItem', 'a'), item('numberedListItem', 'b')], '1. a\n2. b'],
  [
    'numbered run restarts after another block',
    [item('numberedListItem', 'a'), item('numberedListItem', 'b'), p('x'), item('numberedListItem', 'c')],
    '1. a\n2. b\n\nx\n\n1. c',
  ],
  [
    'bullets in numbers in bullets',
    [item('bulletListItem', 'a', [item('numberedListItem', 'b', [item('bulletListItem', 'c')])])],
    '- a\n  1. b\n     - c',
  ],
  ['paragraph child of a bullet', [item('bulletListItem', 'a', [p('more')])], '- a\n\n  more'],
  [
    'checklist with children',
    [item('checklistItem', 'a', [item('checklistItem', 'b', [], { checked: true })]), item('checkListItem', 'c', [], { checked: true })],
    '- [ ] a\n  - [x] b\n- [x] c',
  ],
  [
    'toggle with children',
    [item('toggleListItem', 'Sum & <more>', [p('body'), item('bulletListItem', 'x')])],
    '<details><summary>Sum &amp; &lt;more&gt;</summary>\n\nbody\n\n- x\n\n</details>',
  ],
  ['quote', [block('quote', [t('one\ntwo')])], '> one\\\n> two'],
  ['code block with language', [block('codeBlock', [t('const a = 1;\nb()')], { language: 'ts' })], '```ts\nconst a = 1;\nb()\n```'],
  ['code block language text is omitted', [block('codeBlock', [t('x')], { language: 'text' })], '```\nx\n```'],
  ['code block holding backticks', [block('codeBlock', [t('a ``` b')], { language: 'md' })], '````md\na ``` b\n````'],
  ['notify info', [block('notify', [t('n')], { type: 'info' })], '> [!NOTE]\n> n'],
  ['notify success', [block('notify', [t('n')], { type: 'success' })], '> [!TIP]\n> n'],
  ['notify warning', [block('notify', [t('n')], { type: 'warning' })], '> [!WARNING]\n> n'],
  ['notify error', [block('notify', [t('n')], { type: 'error' })], '> [!CAUTION]\n> n'],
  ['divider', [p('a'), block('divider', undefined), p('b')], 'a\n\n---\n\nb'],
  [
    'table with a pipe in a cell, a hard break and a list on one line',
    [
      {
        type: 'blockTable',
        props: {},
        content: {
          type: 'blockTableContent',
          rows: [
            { cells: [cellOf(p('H1')), cellOf(block('paragraph', [t('H2', { bold: true })]))] },
            { cells: [cellOf(p('x|y')), cellOf(p('z\nw'))] },
            { cells: [cellOf(p('a\\')), cellOf(item('bulletListItem', 'one'), item('bulletListItem', 'two'))] },
            { cells: [cellOf(p('only'))] },
          ],
        },
      },
    ],
    '| H1 | **H2** |\n| --- | --- |\n| x\\|y | z<br>w |\n| a\\\\ | - one<br>- two |\n| only |  |',
  ],
  ['bold', [block('paragraph', [t('b', { bold: true })])], '**b**'],
  ['italic', [block('paragraph', [t('i', { italic: true })])], '*i*'],
  ['strike', [block('paragraph', [t('s', { strike: true })])], '~~s~~'],
  ['code', [block('paragraph', [t('c', { code: true })])], '`c`'],
  ['underline and colors are dropped', [block('paragraph', [t('u', { underline: true })])], 'u'],
  ['bold italic', [block('paragraph', [t('x', { bold: true, italic: true })])], '***x***'],
  ['code wins over other styles', [block('paragraph', [t('x', { bold: true, code: true })])], '`x`'],
  ['code span holding a backtick', [block('paragraph', [t('a`b', { code: true })])], '``a`b``'],
  ['spaces stay outside the markers', [block('paragraph', [t('a '), t('b ', { bold: true }), t('c')])], 'a **b** c'],
  ['same styles merge', [block('paragraph', [t('a', { bold: true }), t('b', { bold: true })])], '**ab**'],
  [
    'link and mention',
    [
      block('paragraph', [
        t('Hi '),
        { type: 'mention', props: { id: 'u1', slug: 'dana', name: 'Dana' } },
        t(' see '),
        { type: 'link', href: 'https://x.dev/a b', content: [t('site')] },
      ]),
    ],
    'Hi @Dana see [site](https://x.dev/a%20b)',
  ],
  [
    'text that needs escaping',
    [p('1. a_b *x* [y] <z> `c` \\'), p('# no'), p('- no'), p('> no'), p('+ no'), p('2) no')],
    [String.raw`1\. a\_b \*x\* \[y\] \<z> \`c\` \\`, '\\# no', '\\- no', '\\> no', '\\+ no', '2\\) no'].join('\n\n'),
  ],
  ['image with a file', [media('image', imageId, 'cat.png')], '![cat.png](files/cat.png)'],
  ['image with a caption', [media('image', imageId, 'cat.png', 'A cat')], '![A cat](files/cat.png)'],
  ['image without a file', [media('image', '11111111-2222-4333-8444-555555555555', 'cat.png')], '_cat.png_'],
  ['video with a file', [media('video', videoId, 'my clip.mp4')], '[my clip.mp4](files/my%20clip.mp4)'],
  ['audio and file without a file', [media('audio', 'x', 'a.mp3'), media('file', 'x', 'b.pdf', 'Notes')], '_a.mp3_\n\n_b.pdf_\n\nNotes'],
  ['numbered run from its start', [item('numberedListItem', 'x', [], { start: 3 }), item('numberedListItem', 'y')], '3. x\n4. y'],
  ["a later item's start is ignored", [item('numberedListItem', 'a'), item('numberedListItem', 'b', [], { start: 7 })], '1. a\n2. b'],
  [
    'no number in a run passes nine digits',
    [item('numberedListItem', 'x', [], { start: 999_999_999 }), item('numberedListItem', 'y')],
    '999999998. x\n999999999. y',
  ],
  ['a start past nine digits is cut to them', [item('numberedListItem', 'x', [], { start: 1e12 })], '999999999. x'],
  [
    'a nested run from another number than 1 stands apart from a numbered parent',
    [item('numberedListItem', 'a', [item('numberedListItem', 'b', [], { start: 3 }), item('numberedListItem', 'c')])],
    '1. a\n\n   3. b\n   4. c',
  ],
  [
    'a nested run from another number than 1 stands apart from a bullet parent',
    [item('bulletListItem', 'a', [item('numberedListItem', 'b', [], { start: 2 })])],
    '- a\n\n  2. b',
  ],
  [
    'a nested run from another number than 1 stands apart from an empty checklist item, whose box is text',
    [block('checkListItem', [], {}, [item('numberedListItem', 'b', [], { start: 3 })])],
    '- [ ]\n\n  3. b',
  ],
  [
    'an image on the asset CDN stays embedded',
    [block('image', undefined, { url: 'https://assets.example/0123abcd.png', name: 'chart' })],
    '![chart](https://assets.example/0123abcd.png)',
  ],
  [
    'image stored as an organization key stays its name',
    [block('image', undefined, { url: 'org-1/user/key.webp', name: 'public.webp' })],
    '_public.webp_',
  ],
  ['link card', [block('linkCard', undefined, { url: 'https://example.com/post', title: 'A post' })], '[A post](https://example.com/post)'],
  [
    'link card without a title',
    [block('linkCard', undefined, { url: 'https://example.com/post', title: '' })],
    '[https://example.com/post](https://example.com/post)',
  ],
  ['link card without an http link keeps its title', [block('linkCard', undefined, { url: 'javascript:alert(1)', title: '# Odd' })], '\\# Odd'],
  ['unknown block type with children', [block('callout', [t('Box')], {}, [p('in')]), block('mystery', undefined)], 'Box\n\nin'],
  ['children of a non-list block follow it', [p('a', [p('b')])], 'a\n\nb'],
];

describe('blocksToMarkdown', () => {
  it.each(rows)('%s', (_name, blocks, expected) => {
    expect(blocksToMarkdown(blocks, resolveFile)).toBe(expected);
  });
});

// A stored description is anyone's text: its export must not run code in a Markdown viewer, and must not throw.
describe('blocksToMarkdown of a hostile document', () => {
  const link = (href: string) => [block('paragraph', [{ type: 'link', href, content: [t('click')] }])];

  it.each([
    ['https://x.dev/a?b=1&c=2', '[click](https://x.dev/a?b=1&c=2)'],
    ['MAILTO:ann@x.dev', '[click](MAILTO:ann@x.dev)'],
    ['../files/a b.png', '[click](../files/a%20b.png)'],
    ['javascript:alert(1)', 'click'],
    ['JavaScript:alert(1)', 'click'],
    [' \u0001javascript:alert(1)', 'click'],
    ['java\nscript:alert(1)', 'click'],
    ['data:text/html,<script>alert(1)</script>', 'click'],
    ['file:///etc/passwd', 'click'],
    ['vbscript:msgbox(1)', 'click'],
    ['//evil.example/x', 'click'],
    ['\\\\evil\\share', 'click'],
    ['&#106;avascript:alert(1)', '[click](%26#106;avascript:alert%281%29)'],
    ['javascript\\:alert(1)', '[click](javascript%5C:alert%281%29)'],
  ])('links %j as %j', (href, expected) => {
    expect(blocksToMarkdown(link(href), resolveFile)).toBe(expected);
  });

  const tableOf = (cell: Inline[]): DescriptionBlock[] => [
    {
      type: 'blockTable',
      content: { type: 'blockTableContent', rows: [{ cells: [cellOf(p('h'))] }, { cells: [cellOf(block('paragraph', cell))] }] },
    },
  ];

  it.each([
    ['raw HTML', '\\|<img src=x onerror=alert(1)>', '`\\\\\\|<img src=x onerror=alert(1)>`'],
    ['a javascript: link', 'a\\|[x](javascript:alert(1))', '`a\\\\\\|[x](javascript:alert(1))`'],
  ])('keeps code that spells %s after a backslash and a pipe inside its table cell', (_name, code, expected) => {
    expect(blocksToMarkdown(tableOf([t(code, { code: true })]), resolveFile)).toBe(`| h |\n| --- |\n| ${expected} |`);
  });

  it('keeps a code language to one word, so the fence holds', () => {
    expect(blocksToMarkdown([block('codeBlock', [t('x')], { language: 'js\n<script>alert(1)</script>' })], resolveFile)).toBe('```js\nx\n```');
    expect(blocksToMarkdown([block('codeBlock', [t('x')], { language: 'a`b' })], resolveFile)).toBe('```a\nx\n```');
  });

  const deep = (levels: number): DescriptionBlock[] => {
    let blocks: DescriptionBlock[] = [p('bottom')];
    for (let level = 0; level < levels; level++) blocks = [p(`level ${level}`, blocks)];
    return blocks;
  };

  it.each([
    ['a null block', [null]],
    ['a number and a string as blocks', [1, 'x', p('kept')]],
    ['a null child', [{ type: 'paragraph', content: [t('kept')], children: [null] }]],
    ['children that are no list', [{ type: 'paragraph', content: [t('kept')], children: { length: 1 } }]],
    [
      'props that are no object',
      [
        { type: 'image', props: null },
        { type: 'checkListItem', props: 'x', content: [t('kept')] },
      ],
    ],
    ['table content that is null', [{ type: 'table', content: null }]],
    ['20,000 levels of children', deep(20_000)],
  ])('writes %s without failing', (_name, blocks) => {
    expect(() => blocksToMarkdown(blocks as DescriptionBlock[], resolveFile)).not.toThrow();
  });
});
