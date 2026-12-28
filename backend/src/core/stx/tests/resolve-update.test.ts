// review:unreviewed

import { describe, expect, it } from 'vitest';
import { resolveFieldOps } from '#/core/stx/resolve-update';

const storedAt = 1700000000000;
const entity = { id: 'a1', name: 'stored', stx: { fieldTimestamps: { name: storedAt } } };

describe('resolveFieldOps write ordering', () => {
  const resolve = (fieldTimestamps: Record<string, number>, stored = entity) => resolveFieldOps(stored, { name: 'edited' }, { fieldTimestamps });
  const timeStoredFor = (fieldTimestamps: Record<string, number>, stored = entity) => {
    const resolved = resolve(fieldTimestamps, stored);
    if (!resolved.changed) throw new Error('expected the edit to be accepted');
    return resolved.stx.fieldTimestamps.name;
  };

  // A queued edit, and one sent again after its response was lost.
  it('an edit made before the stored one loses, however late it arrives', () => {
    expect(resolve({ name: storedAt - 1 }).changed).toBe(false);
  });

  it('an edit made after the stored one wins, and its time is stored as sent', () => {
    expect(timeStoredFor({ name: 1750000000000 })).toBe(1750000000000);
  });

  // Clients keep a cached description while its time is equal.
  it('an edit of the same millisecond wins with a later time', () => {
    expect(timeStoredFor({ name: storedAt })).toBe(storedAt + 1);
  });

  it.each([
    ['without a time', {}],
    ['with a time in the future', { name: Date.now() + 3_600_000 }],
  ])('a field %s counts as edited on arrival', (_case, fieldTimestamps) => {
    const stored = timeStoredFor(fieldTimestamps);
    expect(stored).toBeGreaterThan(storedAt);
    expect(stored).toBeLessThanOrEqual(Date.now());
  });

  it('a stored time ahead of the clock loses to an edit made now, which still gets a later time', () => {
    const ahead = Date.now() + 3_600_000;
    expect(timeStoredFor({ name: Date.now() }, { ...entity, stx: { fieldTimestamps: { name: ahead } } })).toBe(ahead + 1);
  });

  it('an array delta that adds a present id and removes an absent one changes nothing', () => {
    const resolved = resolveFieldOps({ ...entity, labels: ['present'] }, { labels: { add: ['present'], remove: ['absent'] } });
    expect(resolved.changed).toBe(false);
  });
});
