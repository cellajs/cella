// review:unreviewed

import { describe, expect, it } from 'vitest';
import { mergeSlotArrangements, type SlotToolsConfig } from './tools-config.ts';

describe('mergeSlotArrangements', () => {
  it.each<[string, (SlotToolsConfig | undefined)[], SlotToolsConfig | undefined]>([
    ['no layer', [], undefined],
    ['only empty layers', [undefined, {}, { order: [], hidden: [] }], undefined],
    ['one layer as it is', [{ order: ['b', 'a'], hidden: ['c'] }], { order: ['b', 'a'], hidden: ['c'] }],
    [
      'hidden as the union of every layer, which a narrower order cannot undo',
      [{ hidden: ['a'] }, { hidden: ['b'] }, { order: ['a', 'b'], hidden: ['c'] }],
      { order: ['a', 'b'], hidden: ['a', 'b', 'c'] },
    ],
    [
      "the narrowest order first, then each broader layer's ids it leaves out",
      [{ order: ['a', 'b', 'c', 'd'] }, { order: ['c', 'b'] }, { order: ['d'] }],
      { order: ['d', 'c', 'b', 'a'], hidden: [] },
    ],
    ['an empty layer between two others changes nothing', [{ order: ['a', 'b'] }, undefined, { order: ['b'] }], { order: ['b', 'a'], hidden: [] }],
    [
      'an id listed twice, in one layer or in several, once',
      [
        { order: ['a', 'a', 'b'], hidden: ['x', 'x'] },
        { order: ['b', 'b'], hidden: ['x'] },
      ],
      { order: ['b', 'a'], hidden: ['x'] },
    ],
    [
      'dialogs whole from the narrowest layer that stores a list',
      [{ dialogs: ['a', 'b'] }, { order: ['a'] }, { dialogs: ['c'] }],
      { order: ['a'], hidden: [], dialogs: ['c'] },
    ],
    [
      'an empty dialogs list, which turns every broader dialog back into a page',
      [{ dialogs: ['a'] }, { dialogs: [] }],
      { order: [], hidden: [], dialogs: [] },
    ],
  ])('%s', (_, layers, expected) => {
    expect(mergeSlotArrangements(...layers)).toEqual(expected);
  });
});
