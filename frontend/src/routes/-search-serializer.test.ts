// review:flipvanhaaren status:reviewed (2026-12-14, 09d8d1d9)

import { describe, expect, it } from 'vitest';
import { parseSearch, stringifySearch } from '~/routes/-search-serializer';

describe('search serializer', () => {
  it('reads every value as a string', () => {
    expect(parseSearch('?q=123&force=true&status=a%2Cb')).toEqual({ q: '123', force: 'true', status: 'a,b' });
  });

  it('writes a list comma-separated and leaves out empty values', () => {
    const search = { q: '123', status: ['a', 'b'], none: [], gone: undefined, force: true, view: '' };
    expect(stringifySearch(search)).toBe('?q=123&status=a,b&force=true');
  });

  it('round-trips a value with reserved characters', () => {
    const search = { q: 'a&b=c+d #1 ü', redirect: '/x/y?z=1' };
    expect(parseSearch(stringifySearch(search))).toEqual(search);
  });
});
