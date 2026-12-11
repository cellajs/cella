// review status:unreviewed

import type { ProductEntityType } from 'shared';

/** Who stamps an edit and when the edit was made: a replayed edit keeps its intent time. */
export interface EditStamp {
  sourceId: string;
  intentMs: number;
  /** HLC counter within `intentMs`; 0 when unset. */
  counter?: number;
  /** True for a queued offline edit sent now: it loses to an edit made later elsewhere. */
  replayed?: boolean;
}

/** The product a sync scenario edits and reads; the template passes `attachmentProduct`, an app can pass its own. */
export interface BenchProduct {
  type: ProductEntityType;
  /** The text field an edit writes, stored in the column of the same name, snake-cased. */
  field: string;
  /** Seeded rows of the bench organization, indexed from 0. */
  total: number;
  rowId(index: number): string;
  /** The list route under an organization path. */
  listPath(orgPath: string): string;
  /** A PATCH that sets `field` of seeded row `index` to `value`. */
  edit(index: number, value: string, stamp: EditStamp): { path: string; json: object; mutationId: string };
}
