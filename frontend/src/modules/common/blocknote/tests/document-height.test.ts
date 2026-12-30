// review:unreviewed

import { describe, expect, it } from 'vitest';
import { estimateDocumentHeight } from '~/modules/common/blocknote/helpers/document-height';

// Reference heights measured on a feed card's dense static render: 768px wide at 14px (desktop), 331px at 16.625px (phone).
const desktop = { width: 768, fontSize: 14 };
const phone = { width: 331, fontSize: 16.625 };

const text = (length: number) => 'lorem ipsum dolor sit amet '.repeat(Math.ceil(length / 27)).slice(0, length);
const paragraph = (length: number, children: unknown[] = []) => ({ type: 'paragraph', content: [{ type: 'text', text: text(length) }], children });
const image = (props: Record<string, unknown>) => ({ type: 'image', props: { url: 'https://example.com/a.png', ...props } });

const estimate = (blocks: unknown, { width, fontSize }: typeof desktop) => estimateDocumentHeight(blocks, width, fontSize);
const expectNear = (actual: number, measured: number) => expect(Math.abs(actual - measured) / measured).toBeLessThan(0.1);

describe('estimateDocumentHeight', () => {
  it('wraps text by its length at the width and font size', () => {
    expectNear(estimate([paragraph(2500)], desktop), 431);
    expectNear(estimate([paragraph(2500)], phone), 1455);
  });

  it('gives an empty or one-line block its single line box', () => {
    expectNear(estimate([paragraph(0)], desktop), 26.8);
    expectNear(estimate([paragraph(0)], phone), 30.7);
  });

  it('sizes an image by its stored intrinsic ratio, capped at its preview width', () => {
    expectNear(estimate([image({ width: 1600, height: 900 })], desktop), 438);
    expectNear(estimate([image({ width: 1600, height: 900 })], phone), 192);
    expectNear(estimate([image({ width: 800, height: 1200, previewWidth: 300 })], desktop), 456);
  });

  it('indents nested blocks, which then wrap sooner', () => {
    const nested = estimate([paragraph(10, [paragraph(2000)])], desktop);
    expect(nested).toBeGreaterThan(estimate([paragraph(10), paragraph(2000)], desktop));
  });

  it('tolerates what a stored document may hold', () => {
    expect(estimate(null, desktop)).toBe(0);
    expect(estimate({ type: 'paragraph' }, desktop)).toBe(0);
    expect(estimate([null, 'text', { type: 42, props: 'x', content: 'y', children: {} }], desktop)).toBeGreaterThan(0);
  });
});
