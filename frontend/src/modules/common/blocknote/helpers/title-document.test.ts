// review:unreviewed

import { type DescriptionBlock, parseBlocks, titleFromDocument } from 'shared/documents/text-from-block';
import { describe, expect, it } from 'vitest';
import { settleTitleDocument, splitTitleBlocks } from '~/modules/common/blocknote/helpers/title-document';

const line = (id: string, text: string, type = 'paragraph'): DescriptionBlock => ({
  id,
  type,
  props: {},
  content: text ? [{ type: 'text', text, styles: {} }] : [],
  children: [],
});

/** A document as the editor reports it: every block has an id and its children. */
const edited = (title: string, ...body: string[]) => [
  line('block-0', title, 'heading'),
  ...body.map((text, index) => line(`block-${index + 1}`, text)),
];

const image: DescriptionBlock = { id: 'image', type: 'image', props: { url: 'https://example.com/a.png' }, children: [] };

/** Each block as `id: text`, its nested blocks in brackets. */
const outline = (blocks: DescriptionBlock[]): string[] =>
  blocks.map(({ id, content, children }) => {
    const text = Array.isArray(content) ? content.map((inline) => inline.text).join('') : '';
    return `${id}: ${text}${children?.length ? ` [${outline(children).join(', ')}]` : ''}`;
  });

const settle = (blocks: DescriptionBlock[]) => parseBlocks(settleTitleDocument(JSON.stringify(blocks))) ?? [];
const settled = (blocks: DescriptionBlock[]) => outline(settle(blocks));

describe('splitTitleBlocks', () => {
  it('takes block 0 as the title and leaves out the blank lines at the end, keeping one in the middle', () => {
    const { name, body } = splitTitleBlocks(edited('A post', 'First', '', 'Last', '', ''));

    expect(name).toBe('A post');
    expect(outline(body)).toEqual(['block-1: First', 'block-2: ', 'block-3: Last']);
  });

  it('keeps the blocks nested under the title as body', () => {
    const [title, ...rest] = edited('A post', 'Below');
    const nested = { ...title, children: [line('child', 'Nested')] };

    expect(outline(splitTitleBlocks([nested, ...rest]).body)).toEqual(['child: Nested', 'block-1: Below']);
  });

  it('reads a block 0 without inline content as body, and a document without blocks as empty', () => {
    expect(splitTitleBlocks([image, line('block-1', 'Caption')])).toMatchObject({ name: '', body: [{ id: 'image' }, { id: 'block-1' }] });
    expect(splitTitleBlocks([])).toEqual({ name: '', body: [] });
  });
});

describe('settleTitleDocument', () => {
  it('drops the blank lines at the end of a titled document and leaves its title block as it is', () => {
    const blocks = edited('A post', 'First', '', '');

    expect(settled(blocks)).toEqual(['block-0: A post', 'block-1: First']);
    expect(settle(blocks)[0]).toEqual(blocks[0]);
  });

  it('moves the first line of text into an empty title line, keeping the blocks between and after', () => {
    const promoted = settle(edited('', '', 'First', 'Last'));

    expect(titleFromDocument(JSON.stringify(promoted))).toBe('First');
    expect(outline(promoted)).toEqual(['block-0: First', 'block-1: ', 'block-3: Last']);
    expect(promoted[0]).toMatchObject({ type: 'heading' });
  });

  it('leaves the blocks nested under the moved line in its place', () => {
    const blocks = edited('', 'Parent', 'Next');
    blocks[1].children = [line('child', 'Child')];

    expect(settled(blocks)).toEqual(['block-0: Parent', 'child: Child', 'block-2: Next']);
  });

  it('moves a line nested under the empty title before a line below it', () => {
    const blocks = edited('', 'Below');
    blocks[0].children = [line('child', 'Nested')];

    expect(settled(blocks)).toEqual(['block-0: Nested', 'block-1: Below']);
  });

  it('puts the first line above an image that took the place of the title line', () => {
    expect(settled([image, line('block-1', 'Caption')])).toEqual(['block-1: Caption', 'image: ']);
  });

  it('leaves a document without text, or with a first line too long for a title, unchanged', () => {
    for (const blocks of [edited('', ''), [], edited('', 'a'.repeat(256))]) {
      const document = JSON.stringify(blocks);
      expect(settleTitleDocument(document)).toBe(document);
    }
  });
});
