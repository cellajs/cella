// review:unreviewed

import { getTableColumns } from 'drizzle-orm';
import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import { getEntityTable } from '#/tables';
import { buildInsertableProduct } from './product-mock-registry';
import { productMocksByType } from './product-mocks.gen';

// `satisfies` already makes a missing key a compile error; this guard catches runtime insert-readiness regressions.
describe('product mock registry', () => {
  const productTypes = appConfig.productEntityTypes;

  it('covers at least one product type (guard against registry drift)', () => {
    expect(productTypes.length).toBeGreaterThan(0);
  });

  for (const entityType of productTypes) {
    describe(entityType, () => {
      it('has a registered mock', () => {
        expect(productMocksByType[entityType]).toBeTypeOf('function');
      });

      it('passes the key on to the mock: the same key gives the same row, another key another row', () => {
        const mock = productMocksByType[entityType];
        expect(mock('registry:a')).toEqual(mock('registry:a'));
        expect(mock('registry:a').id).not.toBe(mock('registry:b').id);
        expect(buildInsertableProduct(entityType, {}, 'registry:a').id).toBe(mock('registry:a').id);
      });

      it('gives the row a select returns: every column of the table and no other key', () => {
        const columns = Object.keys(getTableColumns(getEntityTable(entityType)));
        expect(Object.keys(productMocksByType[entityType]()).sort()).toEqual(columns.sort());
      });

      it('builds an insert-ready row: generated columns dropped, overrides applied', () => {
        const row = buildInsertableProduct(entityType, { id: 'override-id' });
        expect(row.id).toBe('override-id');

        const generatedColumns = Object.entries(getTableColumns(getEntityTable(entityType)))
          .filter(([, column]) => column.generated)
          .map(([prop]) => prop);
        for (const prop of generatedColumns) expect(row).not.toHaveProperty(prop);
      });
    });
  }
});
