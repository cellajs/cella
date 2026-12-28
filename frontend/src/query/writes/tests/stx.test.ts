// review:unreviewed

import { describe, expect, it } from 'vitest';
import { createStxForUpdate } from '~/query/writes/stx';

describe('the edit times of an update', () => {
  // The server and the description guard read an equal time as no later edit.
  it('gives the fields of one edit one time, later than the edit before it, also within a millisecond', () => {
    const [first, second] = [createStxForUpdate(['name', 'status']), createStxForUpdate(['name'])].map(({ fieldTimestamps }) => fieldTimestamps);

    expect(first.status).toBe(first.name);
    expect(second.name).toBeGreaterThan(first.name);
  });
});
