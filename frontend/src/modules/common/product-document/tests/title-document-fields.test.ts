// review:unreviewed

import { titleFromDocument } from 'shared/documents/text-from-block';
import { describe, expect, it } from 'vitest';
import { emptyTitleDocument, seededTitleDocument } from '~/modules/common/blocknote/helpers/title-document';
import { isSeedDocument, promoteTitle, titleDocumentFields } from '~/modules/common/product-document/title-document-fields';

/** A document as the editor reports it: every block has an id and its children, which the seed it grew from lacks. */
const edited = (title: string, ...body: string[]) =>
  JSON.stringify([
    { id: 'block-0', type: 'heading', props: { level: 3 }, content: title ? [{ type: 'text', text: title, styles: {} }] : [], children: [] },
    ...body.map((text, index) => ({
      id: `block-${index + 1}`,
      type: 'paragraph',
      props: {},
      content: text ? [{ type: 'text', text, styles: {} }] : [],
      children: [],
    })),
  ]);

describe('isSeedDocument', () => {
  it('reads a document typed back to nothing as the empty seed, though the strings differ', () => {
    expect(edited('')).not.toBe(emptyTitleDocument(3));
    expect(isSeedDocument(edited(''))).toBe(true);
    expect(isSeedDocument(edited('', ''))).toBe(true);
  });

  it('reads a title or a body as content', () => {
    expect(isSeedDocument(edited('A post'))).toBe(false);
    expect(isSeedDocument(edited('', 'Body'))).toBe(false);
  });

  it('reads a document that still holds only its seed title as the seed', () => {
    expect(isSeedDocument(seededTitleDocument('Week 1', 3), 'Week 1')).toBe(true);
    expect(isSeedDocument(edited('Week 1', ''), 'Week 1')).toBe(true);
    expect(isSeedDocument(edited('Week 1 result'), 'Week 1')).toBe(false);
    expect(isSeedDocument(edited(''), 'Week 1')).toBe(false);
  });
});

describe('titleDocumentFields', () => {
  it('takes the title as name and drops the empty blocks at the end, keeping one in the middle', () => {
    const { name, description } = titleDocumentFields(edited('A post', 'First', '', 'Last', '', ''));

    expect(name).toBe('A post');
    expect((JSON.parse(description) as { id: string }[]).map((block) => block.id)).toEqual(['block-0', 'block-1', 'block-2', 'block-3']);
  });
});

describe('promoteTitle', () => {
  /** Each block of a document as `id: text`, its nested blocks in brackets. */
  const outline = (strBlocks: string) => {
    interface Block {
      id: string;
      content?: { text: string }[];
      children?: Block[];
    }
    const line = ({ id, content, children }: Block): string =>
      `${id}: ${content?.map(({ text }) => text).join('') ?? ''}${children?.length ? ` [${children.map(line).join(', ')}]` : ''}`;
    return (JSON.parse(strBlocks) as Block[]).map(line);
  };

  it('moves the first line of text into an empty title line, keeping the blocks between and after', () => {
    const promoted = promoteTitle(edited('', '', 'First', 'Last'));

    expect(titleFromDocument(promoted)).toBe('First');
    expect(outline(promoted)).toEqual(['block-0: First', 'block-1: ', 'block-3: Last']);
    expect((JSON.parse(promoted) as unknown[])[0]).toMatchObject({ type: 'heading', props: { level: 3 } });
  });

  it('leaves the blocks nested under the moved line in its place', () => {
    const blocks = JSON.parse(edited('', 'Parent', 'Next')) as { children?: unknown[] }[];
    blocks[1].children = [{ id: 'child', type: 'paragraph', content: [{ type: 'text', text: 'Child', styles: {} }], children: [] }];

    expect(outline(promoteTitle(JSON.stringify(blocks)))).toEqual(['block-0: Parent', 'child: Child', 'block-2: Next']);
  });

  it('puts the first line above an image that took the place of the title line', () => {
    const image = { id: 'image', type: 'image', props: { url: 'https://example.com/a.png' }, children: [] };
    const [, ...body] = JSON.parse(edited('', 'Caption')) as unknown[];

    expect(outline(promoteTitle(JSON.stringify([image, ...body])))).toEqual(['block-1: Caption', 'image: ']);
  });

  it('leaves a document with a title, without text, or with a first line longer than the bound unchanged', () => {
    for (const document of [edited('A post', 'Body'), edited('', ''), JSON.stringify([])]) expect(promoteTitle(document)).toBe(document);

    const long = edited('', 'a'.repeat(256));
    expect(promoteTitle(long, 255)).toBe(long);
  });
});
