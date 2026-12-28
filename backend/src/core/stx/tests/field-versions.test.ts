// review:unreviewed

import { describe, expect, it } from 'vitest';
import { filterNoOpFields } from '#/core/stx/field-versions';

describe('filterNoOpFields', () => {
  it('removes primitive fields with identical values', () => {
    const entity = { name: 'Hello', status: 'active', count: 5 };
    const incoming = { name: 'Hello', status: 'done', count: 5 };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({ status: 'done' });
  });

  it('drops an array and an object equal to the stored ones, the object in another key order', () => {
    const entity = { labels: ['a', 'b'], flags: { pinned: true, color: 'red' }, order: ['a', 'b'] };
    const incoming = { labels: ['a', 'b'], flags: { color: 'red', pinned: true }, order: ['b', 'a'] };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({ order: ['b', 'a'] });
  });

  it('keeps null if entity value is different', () => {
    const entity = { name: 'Hello' };
    const incoming = { name: null };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({ name: null });
  });

  it('removes null if entity value is also null', () => {
    const entity = { name: null };
    const incoming = { name: null };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({});
  });

  it('keeps boolean fields that changed', () => {
    const entity = { active: true };
    const incoming = { active: false };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({ active: false });
  });

  it('removes boolean fields with same value', () => {
    const entity = { active: true };
    const incoming = { active: true };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({});
  });

  it('returns empty object when all primitives are identical', () => {
    const entity = { name: 'X', status: 'done', count: 3 };
    const incoming = { name: 'X', status: 'done', count: 3 };
    const result = filterNoOpFields(entity, incoming);

    expect(result).toEqual({});
  });
});
