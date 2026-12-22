// review:unreviewed

import { describe, expect, it } from 'vitest';
import { withoutRecentEntry } from '~/utils/recent-searches';

describe('withoutRecentEntry', () => {
  it('drops the entry, and hands back the same array when it holds none, so the store skips the write', () => {
    const list = ['passkeys', 'rate limits'];
    expect(withoutRecentEntry(list, 'passkeys')).toEqual(['rate limits']);
    expect(withoutRecentEntry(list, 'missing')).toBe(list);
  });
});
