// review:reviewed by:flipvanhaaren (2026-12-13, 0e77786f)

import type { HttpResponse } from '@cellajs/cli/bench';
import { getTableName } from 'drizzle-orm';
import type { ProductEntityType } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { productTables } from '#/db/product-tables.app';

/** The product a sync or typing scenario edits and reads; the template passes `attachmentProduct`, an app can pass its own. */
export interface BenchProduct {
  type: ProductEntityType;
  /** The text field an edit writes, stored in the column of the same name, snake-cased. */
  field: string;
  /** Seeded rows of the bench organization, indexed from 0. */
  total: number;
  rowId: (index: number) => string;
  /** The list route under an organization path. */
  listPath: (orgPath: string) => string;
  /** A PATCH that sets `field` of seeded row `index` to `value`, edited at `editedAt` in epoch milliseconds, or now. */
  edit: (index: number, value: string, editedAt?: number) => { path: string; json: object; value: string };
}

/** Whether the response to an edit stored it: an edit made before the row's last one returns 200 with the stored row and writes nothing. */
export function editStored(res: HttpResponse, product: BenchProduct, value: string): boolean {
  if (res.status !== 200) return false;
  const row = res.json();
  return isRecord(row) && row[product.field] === value;
}

/** The table that stores the product's rows. */
export const productTableName = (product: BenchProduct) => getTableName(productTables[product.type]());
