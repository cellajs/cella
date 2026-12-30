// review:unreviewed

import { hierarchy, rowToCheck, rowToCheckFrom } from 'shared';
import { describe, expect, it } from 'vitest';
import { toClientError } from '#/lib/error-handler';

describe('a row to check built without a required ancestor id', () => {
  const product = hierarchy.productTypes.find((type) => hierarchy.getOrderedAncestors(type).length > 0);
  if (!product) throw new Error('No product entity types with ancestors found');
  const [missingChannel] = hierarchy.getOrderedAncestors(product);

  const clientErrorOf = (build: () => unknown) => {
    try {
      build();
    } catch (error) {
      return toClientError(error);
    }
    throw new Error('expected the build to throw');
  };

  it.each([
    ['rowToCheckFrom', () => rowToCheckFrom(product, {})],
    ['rowToCheck', () => rowToCheck(product, { id: 'e1', createdBy: null })],
  ])('returns 400 missing_ancestor from %s', (_builder, build) => {
    expect(clientErrorOf(build)).toMatchObject({ status: 400, type: 'missing_ancestor', entityType: product, meta: { missingChannel } });
  });
});
