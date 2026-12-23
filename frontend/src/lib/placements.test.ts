// review:reviewed by:flipvanhaaren (2026-12-16, ce8ee9e8)

import { assumeNoArrangements, withArrangement } from 'shared/testing/arrangements';
import { describe, expect, it } from 'vitest';
import type { TKey } from '~/lib/i18n-locales';
import { arrangePlacements, isPlacementHidden, keepUnshownIds, resolvePlacementList } from '~/lib/placements';

// Fixtures use synthetic labels that are not real translation keys.
const key = (s: string) => s as TKey;

assumeNoArrangements();

const slot = 'organization.settings' as const;

describe('arrangePlacements', () => {
  const items = [
    { id: 'a', label: key('c:a'), order: 10 },
    { id: 'b', label: key('c:b'), order: 20 },
    { id: 'c', label: key('c:c'), order: 30 },
  ];

  it("puts the app's ordered ids first, the rest after them in declared order, and skips an id that matches no placement", () => {
    withArrangement(slot, { order: ['c', 'ghost', 'b'] }, () => {
      expect(arrangePlacements(slot, items).map((i) => i.id)).toEqual(['c', 'b', 'a']);
    });
  });

  it("drops what the app hides, keeps what the channel hides, and applies the channel's order over the app's", () => {
    withArrangement(slot, { order: ['c', 'b'], hidden: ['b'] }, () => {
      expect(arrangePlacements(slot, items, { order: ['a'], hidden: ['a'] }).map((i) => i.id)).toEqual(['a', 'c']);
    });
  });

  it('gives the order the bar of the slot resolves, for every placement the bar shows', () => {
    withArrangement(slot, { order: ['b', 'c', 'a'] }, () => {
      const slotConfig = { order: ['c'], hidden: ['b'] };
      const shown = resolvePlacementList(slot, items, { slotConfig }).map((i) => i.id);
      expect(
        arrangePlacements(slot, items, slotConfig)
          .map((i) => i.id)
          .filter((id) => shown.includes(id)),
      ).toEqual(shown);
    });
  });
});

describe('isPlacementHidden', () => {
  const item = { id: 'extra', label: key('c:extra'), order: 50 };

  it("lets a channel's stored config hide any placement but a locked one, and the app's arrangements entry hide any", () => {
    const slotConfig = { order: [], hidden: ['extra'] };
    expect(isPlacementHidden(slot, item, { slotConfig })).toBe(true);
    expect(isPlacementHidden(slot, { ...item, locked: true }, { slotConfig })).toBe(false);

    withArrangement(slot, { hidden: ['extra'] }, () => {
      expect(isPlacementHidden(slot, { ...item, locked: true }, {})).toBe(true);
      expect(isPlacementHidden(slot, { id: 'general' }, {})).toBe(false);
    });
  });
});

describe('resolvePlacementList', () => {
  const items = [
    { id: 'general', label: key('c:general'), order: 10, locked: true },
    { id: 'danger', label: key('c:danger'), order: 90, requires: 'delete' as const, locked: true },
    { id: 'extra', label: key('c:extra'), order: 50 },
    { id: 'staff-only', label: key('c:staff'), order: 40, visibleTo: ['organization.admin' as const] },
  ];

  it('drops entries whose required action or visibleTo pair is absent', () => {
    expect(resolvePlacementList(slot, items).map((i) => i.id)).toEqual(['general', 'extra']);
    const full = resolvePlacementList(slot, items, { allowedActions: ['delete'], pairs: ['organization.admin'] });
    expect(full.map((i) => i.id)).toEqual(['general', 'staff-only', 'extra', 'danger']);
  });
});

// A write that could not read some tabs keeps their stored ids, as near their neighbours as the move allows.
describe('keepUnshownIds', () => {
  it.each([
    ['nothing moved', ['a', 'x', 'b'], ['a', 'b'], ['a', 'x', 'b']],
    [
      'a neighbour moved to the top',
      ['attachments', 'lti-A', 'members', 'lti-B', 'settings'],
      ['members', 'attachments', 'settings'],
      ['members', 'attachments', 'lti-A', 'lti-B', 'settings'],
    ],
    ['a neighbour moved to the end', ['a', 'x', 'b', 'c'], ['b', 'c', 'a'], ['b', 'c', 'a', 'x']],
    ['a leading one', ['x', 'a', 'b'], ['b', 'a'], ['x', 'b', 'a']],
    ['a run of two', ['a', 'x', 'y', 'b'], ['b', 'a'], ['b', 'a', 'x', 'y']],
  ])('%s', (_case, stored, arranged, expected) => {
    expect(keepUnshownIds(stored, arranged)).toEqual(expected);
  });
});
