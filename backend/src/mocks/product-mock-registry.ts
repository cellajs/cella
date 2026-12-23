// review:unreviewed

import { getTableColumns } from 'drizzle-orm';
import { appConfig, hierarchy, type ProductEntityType } from 'shared';
import { appProductMocks } from '#/mocks/product-mocks.app';
import { mockAttachment } from '#/modules/attachment/attachment-mocks';
import { mockBundle } from '#/modules/bundle/bundle-mocks';
import { getEntityTable } from '#/tables';

/** A full select-shape row; the same `key` yields the same row. */
export type ProductMockFn = (key?: string) => Record<string, unknown>;

/** A mock per product type: the template's entities here, an app's in `appProductMocks`. */
export const productMocksByType = { attachment: mockAttachment, bundle: mockBundle, ...appProductMocks } as const satisfies Record<
  ProductEntityType,
  ProductMockFn
>;

/** Create an insert-ready product mock by dropping generated columns and applying overrides last. */
export function buildInsertableProduct(
  entityType: ProductEntityType,
  overrides: Record<string, unknown> = {},
  key?: string,
): Record<string, unknown> {
  const columns = getTableColumns(getEntityTable(entityType));
  // The insert drops a key that matches no column: a renamed column would leave a test reading a row it never wrote.
  const unknownProps = Object.keys(overrides).filter((prop) => !(prop in columns));
  if (unknownProps.length) throw new Error(`No ${entityType} column for override ${unknownProps.join(', ')}`);

  const mock = productMocksByType[entityType](key);
  // Postgres rejects an explicit value for a generated column.
  const generatedProps = new Set(
    Object.entries(columns)
      .filter(([, column]) => column.generated)
      .map(([prop]) => prop),
  );
  // Nullable ancestors insert as null unless overridden: the mock's invented ids fail their foreign keys.
  const nullableAncestorKeys = new Set<string>(hierarchy.getNullableAncestors(entityType).map((type) => appConfig.entityIdColumnKeys[type]));
  const row: Record<string, unknown> = {};
  for (const [prop, value] of Object.entries(mock)) {
    // The database draws a row's link code: two rows of one mock key would share the mock's.
    if (generatedProps.has(prop) || prop === 'linkCode') continue;
    row[prop] = nullableAncestorKeys.has(prop) ? null : value;
  }
  return { ...row, ...overrides };
}
