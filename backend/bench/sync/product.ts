// review:reviewed by:flipvanhaaren (2026-12-13, 0e77786f)

import { getTableName } from 'drizzle-orm';
import type { ProductEntityType } from 'shared';
import { productTables } from '#/db/product-tables.app';

/** The parts of an edit's HLC timestamp, who made it and when: a replayed edit keeps its intent time. */
interface EditTimestamp {
  sourceId: string;
  intentMs: number;
  /** HLC counter within `intentMs`; 0 when unset. */
  counter?: number;
  /** True for a queued offline edit sent now: it loses to an edit made later elsewhere. */
  replayed?: boolean;
}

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
  /** A PATCH that sets `field` of seeded row `index` to `value`. */
  edit: (index: number, value: string, timestamp: EditTimestamp) => { path: string; json: object; mutationId: string };
}

/** The table that stores the product's rows. */
export const productTableName = (product: BenchProduct) => getTableName(productTables[product.type]());
