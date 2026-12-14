// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { blocknoteHasContent } from './blocknote-has-content';

const text = (t: string) => ({ type: 'text', text: t, styles: {} });
const paragraph = (t: string, children: object[] = []) => ({ type: 'paragraph', props: {}, content: t ? [text(t)] : [], children });
const image = { type: 'image', props: { url: 'https://x/i.png' }, children: [] };
const table = {
  type: 'table',
  props: {},
  content: { type: 'tableContent', rows: [{ cells: [{ type: 'tableCell', content: [text('cell')] }] }] },
  children: [],
};

describe('blocknoteHasContent', () => {
  it('finds a file, a table and text nested under empty blocks, which a form would otherwise store as blank', () => {
    expect(blocknoteHasContent(JSON.stringify([paragraph('', [image])]))).toBe(true);
    expect(blocknoteHasContent(JSON.stringify([paragraph('', [table])]))).toBe(true);
    expect(blocknoteHasContent(JSON.stringify([paragraph('', [paragraph('', [paragraph('deep')])])]))).toBe(true);

    expect(blocknoteHasContent(JSON.stringify([paragraph('', [paragraph('', [paragraph('')])])]))).toBe(false);
  });
});
