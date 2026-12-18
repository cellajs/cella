// review:unreviewed

import { appConfig, hierarchy, MissingAncestorError, rowToCheck, rowToCheckFrom } from 'shared';
import { describe, expect, it } from 'vitest';

describe('shared rowToCheckFrom', () => {
  const productWithAncestors = hierarchy.productTypes.find((t) => hierarchy.getOrderedAncestors(t).length > 0);

  if (!productWithAncestors) throw new Error('No product entity types with ancestors found: hierarchy config may be empty');

  const ancestors = hierarchy.getOrderedAncestors(productWithAncestors);
  const ancestorIdKeys = ancestors.map((a) => appConfig.entityIdColumnKeys[a]);

  const fullAncestorChannelIds = () => Object.fromEntries(ancestorIdKeys.map((key) => [key, `test-${key}`]));

  it('returns a row to check with entityType and generated id', () => {
    const row = rowToCheckFrom(productWithAncestors, fullAncestorChannelIds());
    expect(row.entityType).toBe(productWithAncestors);
    expect(typeof row.id).toBe('string');
  });

  it('extracts ancestor channel IDs from the input columns', () => {
    const row = rowToCheckFrom(productWithAncestors, fullAncestorChannelIds());
    for (const key of ancestorIdKeys) {
      const ancestor = ancestors[ancestorIdKeys.indexOf(key)];
      expect(row.channelIds[ancestor]).toBe(`test-${key}`);
    }
  });

  it('allows null ancestor IDs (explicit unscoped)', () => {
    const ancestorChannelIds: Record<string, string | null> = fullAncestorChannelIds();
    for (const key of ancestorIdKeys) ancestorChannelIds[key] = null;
    expect(() => rowToCheckFrom(productWithAncestors, ancestorChannelIds)).not.toThrow();
  });

  it('throws MissingAncestorError when a required ancestor ID is missing (undefined)', () => {
    const ancestorChannelIds = fullAncestorChannelIds();
    delete ancestorChannelIds[ancestorIdKeys[0]];
    try {
      rowToCheckFrom(productWithAncestors, ancestorChannelIds);
      expect.unreachable('Expected MissingAncestorError to be thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(MissingAncestorError);
      expect((e as MissingAncestorError).missingKey).toBe(ancestorIdKeys[0]);
      expect((e as MissingAncestorError).missingChannel).toBe(ancestors[0]);
    }
  });
});

// Without the row in `fields`, row-derived grants fail closed with no error.
describe('rowToCheck: carries the row', () => {
  const product = hierarchy.productTypes.find((t) => hierarchy.getOrderedAncestors(t).length > 0);
  if (!product) throw new Error('No product entity types with ancestors found');

  const ancestorIds = Object.fromEntries(hierarchy.getOrderedAncestors(product).map((a) => [appConfig.entityIdColumnKeys[a], `test-${a}`]));

  const entity = { ...ancestorIds, id: 'e1', createdBy: 'u1', shareCode: 'code-1', name: 'irrelevant' };

  it('passes the row through, so row-derived rules can evaluate', () => {
    const row = rowToCheck(product, entity);

    expect(row.fields).toBeDefined();
    expect(row.fields?.shareCode).toBe('code-1');
    expect(row.createdBy).toBe('u1');
  });
});
