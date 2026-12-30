// review:unreviewed

import { describe, expect, it } from 'vitest';
import {
  type DescriptionBlock,
  searchableTextFromBlock,
  searchableTextFromUrl,
  textFromBlock,
  textFromDocument,
  titleFromDocument,
} from './text-from-block.ts';

describe('searchableTextFromUrl', () => {
  it('extracts host and path tokens but skips query strings and fragments', () => {
    const text = searchableTextFromUrl('https://linear.app/acme/issue/SSD-123/haptic-feedback?token=secret&utm_source=test#details');

    expect(text).toContain('linear.app');
    expect(text).toContain('linear');
    expect(text).toContain('SSD-123');
    expect(text).toContain('haptic-feedback');
    expect(text).not.toContain('secret');
    expect(text).not.toContain('utm_source');
    expect(text).not.toContain('details');
  });

  it('ignores non-url storage keys', () => {
    expect(searchableTextFromUrl('attachments/private/abc-123-image.png')).toBe('');
  });
});

describe('searchableTextFromBlock', () => {
  it('includes inline link href metadata and visible text', () => {
    const block: DescriptionBlock = {
      type: 'paragraph',
      props: {},
      content: [
        { type: 'text', text: 'Spec', styles: {} },
        {
          type: 'link',
          href: 'https://example.com/docs/SSD-haptic-feedback',
          content: [{ type: 'text', text: 'reference', styles: {} }],
        },
      ],
      children: [],
    };

    const text = searchableTextFromBlock(block);

    expect(text).toContain('Spec');
    expect(text).toContain('reference');
    expect(text).toContain('example.com');
    expect(text).toContain('SSD-haptic-feedback');
  });

  it('indexes media names but skips non-url media storage keys', () => {
    const block: DescriptionBlock = {
      type: 'file',
      props: { name: 'SSD haptic diagram.pdf', url: 'attachments/private/diagram.pdf' },
      content: undefined,
      children: [],
    };

    const text = searchableTextFromBlock(block);

    expect(text).toContain('SSD haptic diagram.pdf');
    expect(text).not.toContain('attachments/private');
  });
});

const mentionParagraph: DescriptionBlock = {
  type: 'paragraph',
  props: {},
  content: [
    { type: 'text', text: 'Ask', styles: {} },
    { type: 'mention', props: { id: 'u1', slug: 'ada', name: 'Ada Lovelace' } },
    { type: 'text', text: 'about the', styles: {} },
    { type: 'link', href: 'https://example.com/specs/haptics', content: [{ type: 'text', text: 'spec', styles: {} }] },
  ],
  children: [],
};

describe('textFromBlock', () => {
  it('renders mentions as @name and keeps link text', () => {
    expect(textFromBlock(mentionParagraph)).toBe('Ask @Ada Lovelace about the spec');
  });

  it('indexes the mention name for search too', () => {
    const text = searchableTextFromBlock(mentionParagraph);

    expect(text).toContain('@Ada Lovelace');
    expect(text).toContain('spec');
    expect(text).toContain('example.com');
  });
});

describe('textFromDocument', () => {
  it('flattens a stored description with mentions', () => {
    expect(textFromDocument(JSON.stringify([mentionParagraph]))).toBe('Ask @Ada Lovelace about the spec');
  });

  it('is null for legacy html and absent input', () => {
    expect(textFromDocument('<p>hi</p>')).toBeNull();
    expect(textFromDocument(null)).toBeNull();
  });
});

describe('titleFromDocument', () => {
  const run = (text: string, styles = {}) => ({ type: 'text', text, styles });
  const heading = (...content: unknown[]) => ({ type: 'heading', props: { level: 1 }, content, children: [] });
  const titled = (...blocks: unknown[]) => JSON.stringify(blocks);

  it('reads block 0 and joins styled runs as the editor shows them', () => {
    expect(titleFromDocument(titled(heading(run('Project'), run('X', { bold: true }))))).toBe('ProjectX');
    const linked = heading(run('See '), { type: 'link', href: 'https://x', content: [run('this')] });
    expect(titleFromDocument(titled(linked))).toBe('See this');
  });

  it('reads block 0 whatever its type, since the title template is not enforced', () => {
    expect(titleFromDocument(titled({ type: 'paragraph', content: [run('First line')], children: [] }))).toBe('First line');
  });

  it('leaves out the children of block 0, which are body', () => {
    const child = { type: 'paragraph', content: [run('child')], children: [] };
    expect(titleFromDocument(titled({ ...heading(run('Title')), children: [child] }))).toBe('Title');
  });

  it('is empty when block 0 is media, so an image moved to the top does not rename the document', () => {
    const image = { type: 'image', props: { name: 'photo.png', url: 'https://x/photo.png' }, children: [] };
    expect(titleFromDocument(titled(image, heading(run('Title'))))).toBe('');
  });

  it('is empty for an empty title, legacy html and absent input', () => {
    expect(titleFromDocument(titled(heading()))).toBe('');
    expect(titleFromDocument('<p>hi</p>')).toBe('');
    expect(titleFromDocument('[]')).toBe('');
    expect(titleFromDocument(null)).toBe('');
  });

  it('reads a null among the inlines of a stored block as no text', () => {
    expect(titleFromDocument('[{"type":"heading","content":[null,{"type":"text","text":"Title"}]}]')).toBe('Title');
  });
});
