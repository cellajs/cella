// review:unreviewed

import { describe, expect, it } from 'vitest';
import { blocknoteHasContent } from './blocknote-has-content';

const text = (t: string) => ({ type: 'text', text: t, styles: {} });
const paragraph = (t: string, children: object[] = []) => ({ type: 'paragraph', props: {}, content: t ? [text(t)] : [], children });
const image = { type: 'image', props: { url: 'https://x/i.png' }, children: [] };
const tableOf = (cell: object) => ({
  type: 'blockTable',
  props: {},
  content: { type: 'blockTableContent', rows: [{ cells: [{ type: 'blockTableCell', props: {}, content: [cell] }] }] },
  children: [],
});

describe('blocknoteHasContent', () => {
  it('finds a file, a table and text nested under empty blocks, which a form would otherwise store as blank', () => {
    expect(blocknoteHasContent(JSON.stringify([paragraph('', [image])]))).toBe(true);
    expect(blocknoteHasContent(JSON.stringify([paragraph('', [tableOf(paragraph('cell'))])]))).toBe(true);
    expect(blocknoteHasContent(JSON.stringify([paragraph('', [paragraph('', [paragraph('deep')])])]))).toBe(true);

    expect(blocknoteHasContent(JSON.stringify([paragraph('', [paragraph('', [paragraph('')])])]))).toBe(false);
    // A cell holds at least an empty paragraph
    expect(blocknoteHasContent(JSON.stringify([tableOf(paragraph(''))]))).toBe(false);
  });
});
