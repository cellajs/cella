// review:unreviewed

import { describe, expect, it } from 'vitest';
import { compareHLC, isAheadOfClock } from '#/core/stx/hlc';
import { resolveFieldOps } from '#/core/stx/resolve-update';

const storedHLC = '1700000000000:0001:ccccc';
const entity = {
  id: 'a1',
  name: 'stored',
  stx: { mutationId: 'm0', sourceId: 's0', fieldTimestamps: { name: storedHLC } },
};
const earlierHLC = '1600000000000:0001:aaaaa';

describe('resolveFieldOps write ordering', () => {
  const resolve = (fieldTimestamps: Record<string, string>) =>
    resolveFieldOps(entity, { name: 'edited' }, { mutationId: 'm1', sourceId: 'tab-1', fieldTimestamps });

  // A queued edit, and one sent again after its response was lost.
  it('an edit made before the stored one loses, however late it arrives', () => {
    expect(resolve({ name: earlierHLC }).changed).toBe(false);
  });

  it('an edit made after the stored one wins, and its HLC timestamp is stored as sent', () => {
    const laterHLC = '1750000000000:0001:aaaaa';
    const resolved = resolve({ name: laterHLC });
    if (!resolved.changed) throw new Error('expected the later edit to be accepted');
    expect(resolved.stx.fieldTimestamps.name).toBe(laterHLC);
  });

  it.each([
    ['without an HLC timestamp', {}],
    ['timestamped in the future', { name: `${Date.now() + 3_600_000}:0000:aaaaa` }],
  ])('a field %s counts as edited on arrival', (_case, fieldTimestamps) => {
    const resolved = resolve(fieldTimestamps);
    if (!resolved.changed) throw new Error('expected the edit to be accepted');
    expect(compareHLC(resolved.stx.fieldTimestamps.name, storedHLC)).toBe(1);
    expect(isAheadOfClock(resolved.stx.fieldTimestamps.name, 0)).toBe(false);
    // The client's ids stay for idempotency and echo recognition.
    expect(resolved.stx).toMatchObject({ mutationId: 'm1', sourceId: 'tab-1' });
  });

  it('an array delta that adds a present id and removes an absent one changes nothing', () => {
    const resolved = resolveFieldOps(
      { ...entity, labels: ['present'] },
      { labels: { add: ['present'], remove: ['absent'] } },
      { mutationId: 'm1', sourceId: 'tab-1', fieldTimestamps: {} },
    );
    expect(resolved.changed).toBe(false);
  });
});
