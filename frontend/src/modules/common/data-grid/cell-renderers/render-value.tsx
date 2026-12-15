// review:unreviewed

import type { RenderCellProps } from '~/modules/common/data-grid/types';
import { cellValue } from '~/modules/common/data-grid/utils/cell-value';

export function renderValue<TRow>(props: RenderCellProps<TRow>) {
  const value = cellValue(props.row, props.column.key);
  return typeof value === 'string' || typeof value === 'number' ? value : null;
}
