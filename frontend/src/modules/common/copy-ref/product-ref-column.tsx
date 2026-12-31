// review:unreviewed

import type { ProductEntityType } from 'shared';
import type { BreakpointKey } from '~/hooks/use-breakpoints';
import { ProductRef } from '~/modules/common/copy-ref/product-ref';
import type { TableColumn } from '~/modules/common/data-table/types';

interface ProductRefColumnOptions<T> {
  link: (row: T) => string | null;
  copiedText?: (row: T) => string;
  /** By default a phone hides it: its row has no room beside the menu, which copies the same link. */
  minBreakpoint?: BreakpointKey;
}

/** The `#` column of a numbered product: each cell copies its row's link. */
export const productRefColumn = <T extends { number: number }>(
  type: ProductEntityType,
  { link, copiedText, minBreakpoint = 'sm' }: ProductRefColumnOptions<T>,
): TableColumn<T> => ({
  key: 'number',
  name: '#',
  minBreakpoint,
  width: 64,
  renderCell: ({ row, tabIndex }) => (
    <ProductRef type={type} number={row.number} tabIndex={tabIndex} link={() => link(row)} copiedText={copiedText?.(row)} />
  ),
});
