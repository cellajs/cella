// review:unreviewed

import { describe, expect, it } from 'vitest';
import { countDescriptionBlocks, deriveDescription, findSummarySource } from './derive-description-core.ts';
import type { DescriptionBlock } from './text-from-block.ts';

const paragraph = (text: string): DescriptionBlock => ({
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text }],
});

const checklist = (checked: boolean, text = 'todo'): DescriptionBlock => ({
  type: 'checklistItem',
  props: { checked },
  content: [{ type: 'text', text }],
});

const media = (type: string, url: string, attachmentId = ''): DescriptionBlock => ({ type, props: { url, attachmentId, name: 'file' } });
const [a1, a2, a9] = ['0199a1b2-c3d4-7e5f-8a6b-000000000001', '0199a1b2-c3d4-7e5f-8a6b-000000000002', '0199a1b2-c3d4-7e5f-8a6b-000000000009'];

describe('countDescriptionBlocks', () => {
  it('counts checkboxes, media blocks, and collects unique attachment ids in document order', () => {
    const counts = countDescriptionBlocks([
      paragraph('intro'),
      checklist(true),
      checklist(false),
      media('image', a1, a1),
      media('file', 'seed/doc.pdf', a2),
      // External media URL: counted, but contributes no attachment id
      media('video', 'https://example.com/clip.mp4'),
      media('image', a1, a1),
      // A link is an attachment too: its tile identifies the row
      media('linkCard', 'https://example.com/post', a9),
    ]);

    expect(counts.checkboxCount).toBe(2);
    expect(counts.checkedCount).toBe(1);
    expect(counts.attachmentCount).toBe(5);
    expect(counts.attachments).toEqual([a1, a2, a9]);
    expect(counts.expandable).toBe(true);
  });

  it('walks nested children', () => {
    const counts = countDescriptionBlocks([{ ...paragraph('parent'), children: [media('image', a9, a9), checklist(true)] }]);
    expect(counts.attachments).toEqual([a9]);
    expect(counts.checkboxCount).toBe(1);
    expect(counts.expandable).toBe(false);
  });

  // Retention deletes an owned attachment no description lists: a file in a table cell must count
  it('walks block table cells', () => {
    const cell = (...content: DescriptionBlock[]) => ({ type: 'blockTableCell', content });
    const table: DescriptionBlock = {
      type: 'blockTable',
      content: { type: 'blockTableContent', rows: [{ cells: [cell(paragraph('photo')), cell(media('image', a9, a9), checklist(true))] }] },
    };
    const counts = countDescriptionBlocks([table]);
    expect([counts.attachments, counts.checkboxCount, counts.checkedCount]).toEqual([[a9], 1, 1]);
  });

  // A card shows "..." for it, beside the count of files it already has
  it('is expandable when more than files and blank lines follow the summary', () => {
    const expandable = (...blocks: DescriptionBlock[]) => countDescriptionBlocks(blocks).expandable;
    const table: DescriptionBlock = { type: 'blockTable', props: {}, content: { type: 'blockTableContent', rows: [] } };
    expect([expandable(media('file', a1), media('file', a2), paragraph('')), expandable(paragraph('title'), media('image', a1))]).toEqual([
      false,
      false,
    ]);
    expect([
      expandable(paragraph('title'), paragraph('more')),
      expandable(media('file', a1), table),
      expandable(media('file', a1), checklist(false)),
    ]).toEqual([true, true, true]);
  });

  it('must not collect an attachment id that is no UUID, and takes the id-shaped url of a block from before the prop', () => {
    const counts = countDescriptionBlocks([media('image', 'seed/a.png', '../not-an-id'), media('image', a9)]);
    expect(counts.attachments).toEqual([a9]);
  });

  it('ignores media blocks with empty or blank references', () => {
    const counts = countDescriptionBlocks([media('image', '', ''), media('video', '  ')]);
    expect(counts.attachmentCount).toBe(0);
    expect(counts.attachments).toEqual([]);
  });
});

describe('findSummarySource', () => {
  it('prefers the first non-checklist block with text and reports its plain-text length', () => {
    const { source, summaryLength } = findSummarySource([checklist(true, 'skip me'), paragraph('summary here')]);
    expect(source?.type).toBe('paragraph');
    expect(summaryLength).toBe('summary here'.length);
  });

  it('falls back to the first block when nothing else has text', () => {
    const { source } = findSummarySource([checklist(false, 'only checklist')]);
    expect(source?.type).toBe('checklistItem');
  });
});

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';

const mention = (id: string, name = 'someone') => ({ type: 'mention', props: { id, name, slug: name } });

describe('deriveDescription', () => {
  it('reads the title from block 0 and the search text from every block', () => {
    const derived = deriveDescription(
      JSON.stringify([
        { type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: '  Sprint retro ' }] },
        paragraph('went   well'),
        media('image', 'https://example.com/docs/plan.png', a1),
      ]),
    );
    expect(derived.name).toBe('Sprint retro');
    expect(derived.keywords).toBe('Sprint retro went well file example.com example docs plan.png');
    expect(derived.keywords.match(/Sprint retro/g)).toHaveLength(1);
  });

  it('cuts the title to the length a name column holds', () => {
    expect(deriveDescription(JSON.stringify([paragraph(`${'a'.repeat(254)} bc`)])).name).toBe('a'.repeat(254));
  });

  it('leaves a NUL character out of the title and the search text, which a text column cannot hold', () => {
    const derived = deriveDescription(JSON.stringify([paragraph('Ti\u0000tle'), paragraph('bo\u0000dy')]));
    expect(derived.name).toBe('Title');
    expect(derived.keywords).toBe('Title body');
  });

  it('caps the search text at 900 characters', () => {
    expect(deriveDescription(JSON.stringify([paragraph('x '.repeat(2000))])).keywords).toHaveLength(900);
  });

  it('collects media attachment ids into attachments and counts', () => {
    const derived = deriveDescription(
      JSON.stringify([
        media('image', a1, a1),
        { ...paragraph('parent'), children: [media('file', 'seed/doc.pdf', a2), media('image', a1, a1)] },
        media('video', 'https://example.com/clip.mp4'),
      ]),
    );
    expect(derived.attachments).toEqual([a1, a2]);
    expect(derived.counts).toEqual({ expandable: false, checkboxCount: 0, checkedCount: 0, attachmentCount: 4, attachments: [a1, a2] });
  });

  it('counts checklist items, nested ones included', () => {
    const { counts } = deriveDescription(JSON.stringify([checklist(true), { ...checklist(false), children: [checklist(true)] }]));
    expect(counts).toMatchObject({ checkboxCount: 3, checkedCount: 2 });
  });

  it('finds mention nodes at any depth, unique and in document order', () => {
    const derived = deriveDescription(
      JSON.stringify([
        { type: 'paragraph', content: [{ type: 'text', text: 'Hi ' }, mention(alice, 'Alice')] },
        {
          type: 'bulletListItem',
          content: [],
          children: [{ type: 'paragraph', content: [mention(bob, 'Bob'), mention(alice, 'Alice')] }],
        },
      ]),
    );
    expect(derived.mentions).toEqual([alice, bob]);
    expect(derived.keywords).toBe('Hi @Alice @Bob @Alice');
  });

  it('reads mentions from the spans of an HTML body, which has no blocks', () => {
    const html = `<p>Hi <span data-mention-id="${alice}">@ Alice</span> and <span data-mention-id="${alice}">@ A</span></p>`;
    expect(deriveDescription(html)).toMatchObject({ name: '', keywords: '', attachments: [], mentions: [alice] });
  });

  it('reads a mention id written in upper case as the id the database stores', () => {
    const stored = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
    expect(deriveDescription(JSON.stringify([{ type: 'paragraph', content: [mention(stored.toUpperCase())] }])).mentions).toEqual([stored]);
  });

  it('ignores mention ids that are not UUIDs, so a hand-written node or attribute identifies no recipient', () => {
    expect(deriveDescription('<span data-mention-id="not-a-uuid">@ X</span>').mentions).toEqual([]);
    expect(deriveDescription(JSON.stringify([{ type: 'paragraph', content: [mention('not-a-uuid')] }])).mentions).toEqual([]);
  });

  it('derives nothing from an empty, absent or malformed body, and never throws', () => {
    const empty = { name: '', keywords: '', summary: '', summaryLength: 0, attachments: [], mentions: [], blocks: [] };
    for (const body of [null, undefined, '', '[]', '<p>no mentions here</p>', '[{"type":', '{"type":"heading"}']) {
      expect(deriveDescription(body)).toMatchObject(empty);
      expect(deriveDescription(body).counts.attachmentCount).toBe(0);
    }
    const { blocks: _blocks, ...malformed } = empty;
    expect(deriveDescription('[null, {"type": "paragraph", "children": [null]}]')).toMatchObject(malformed);
  });
});

describe('deriveDescription summary', () => {
  const summaryOf = (blocks: DescriptionBlock[]) => deriveDescription(JSON.stringify(blocks));
  const emptyParagraph: DescriptionBlock = { type: 'paragraph', props: {}, content: [] };

  it('is the first block with text, as a one-block description, with its plain-text length', () => {
    const first = {
      type: 'paragraph',
      props: {},
      content: [
        { type: 'text', text: 'Ship ' },
        { type: 'text', text: 'it', styles: { bold: true } },
      ],
    };
    const derived = summaryOf([first, paragraph('second')]);
    expect(derived.summary).toBe(JSON.stringify([first]));
    expect(JSON.parse(derived.summary)).toEqual([first]);
    expect(derived.summaryLength).toBe('Ship it'.length);
  });

  it('skips checklist items, and falls back to the first block when they are all there is', () => {
    expect(summaryOf([checklist(true, 'skip me'), paragraph('the summary')]).summary).toBe(JSON.stringify([paragraph('the summary')]));
    const onlyChecklist = summaryOf([checklist(false, 'first'), checklist(true, 'second')]);
    expect(onlyChecklist.summary).toBe(JSON.stringify([checklist(false, 'first')]));
    expect(onlyChecklist.summaryLength).toBe('first'.length);
  });

  it('skips a leading image or empty paragraph', () => {
    const image = media('image', 'https://example.com/a.png');
    expect(summaryOf([image, paragraph('caption')]).summary).toBe(JSON.stringify([paragraph('caption')]));
    expect(summaryOf([emptyParagraph, paragraph('body')]).summary).toBe(JSON.stringify([paragraph('body')]));
  });

  it('is the first block, with length 0, when no block has text', () => {
    const image = media('image', 'https://example.com/a.png');
    expect(summaryOf([image, emptyParagraph])).toMatchObject({ summary: JSON.stringify([image]), summaryLength: 0 });
  });

  it('is empty for an empty, malformed or non-block description', () => {
    for (const body of [null, '', '[]', '[{"type":', '<p>legacy html</p>', '{"type":"paragraph"}', '[null]', '["text"]']) {
      expect(deriveDescription(body)).toMatchObject({ summary: '', summaryLength: 0 });
    }
  });
});
