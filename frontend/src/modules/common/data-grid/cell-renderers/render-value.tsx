// review:unreviewed

import type { RenderCellProps } from '../types';
import { cellValue } from '../utils/cell-value';

export function renderValue<R, SR>(props: RenderCellProps<R, SR>) {
  const value = cellValue(props.row, props.column.key);
  return typeof value === 'string' || typeof value === 'number' ? value : null;
}
