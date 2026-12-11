// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { filterWithRefusal, takeWithRestriction } from '#/utils/batch-refusals';

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

describe('batch refusals', () => {
  it('records each refused id under its reason', () => {
    const filtered = filterWithRefusal(items, (item) => item.id !== 'b', 'slug_exists');
    const limited = takeWithRestriction(filtered.items, 1, 'org_limit_reached', filtered.refusalState);

    expect(limited.items).toEqual([{ id: 'a' }]);
    expect(limited.refusalState).toEqual({
      refusedIds: ['b', 'c'],
      refusalReasons: { slug_exists: ['b'], org_limit_reached: ['c'] },
    });
  });

  it('takes nothing when the restriction is below zero', () => {
    const limited = takeWithRestriction(items, -2, 'org_limit_reached');

    expect(limited.items).toEqual([]);
    expect(limited.refusalState.refusedIds).toEqual(['a', 'b', 'c']);
  });

  it('adds no reason when nothing is refused for it', () => {
    const filtered = filterWithRefusal(items, () => false, 'slug_exists');
    const limited = takeWithRestriction(filtered.items, 1, 'org_limit_reached', filtered.refusalState);

    expect(limited.items).toEqual([]);
    expect(Object.keys(limited.refusalState.refusalReasons)).toEqual(['slug_exists']);
    expect(filterWithRefusal(items, () => true, 'slug_exists').refusalState.refusalReasons).toEqual({});
  });
});
