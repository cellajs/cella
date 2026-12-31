// review:unreviewed

import { createContext, use, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { RenderCheckbox } from '~/modules/common/data-grid/cell-renderers/render-checkbox';
import type { CalculatedColumn, Column, GridSelection } from '~/modules/common/data-grid/types';
import { cellValue } from '~/modules/common/data-grid/utils/cell-value';

export const checkboxColumnKey = 'checkbox-column';

interface RowCheckbox {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean, isShiftClick: boolean) => void;
}

interface HeaderCheckbox {
  readonly checked: boolean;
  readonly indeterminate: boolean;
  readonly onChange: (checked: boolean) => void;
}

/** Each row provides its own, with a setter bound to the row. */
export const RowCheckboxContext = createContext<RowCheckbox | null>(null);
export const HeaderCheckboxContext = createContext<HeaderCheckbox | null>(null);

/** Rows are selectable only while this column is visible: its breakpoint decides where selection works. */
export const checkboxColumn = <TRow,>(): Column<TRow> => ({
  key: checkboxColumnKey,
  name: '',
  width: 35,
  minWidth: 35,
  maxWidth: 35,
  minBreakpoint: 'sm',
  renderHeaderCell: ({ tabIndex }) => <HeaderCheckboxCell tabIndex={tabIndex} />,
  renderCell: ({ row, tabIndex }) => <RowCheckboxCell name={cellValue(row, 'name')} tabIndex={tabIndex} />,
});

function HeaderCheckboxCell({ tabIndex }: { tabIndex: number }) {
  const { t } = useTranslation();
  const { checked, indeterminate, onChange } = useHeaderCheckbox();

  return (
    <RenderCheckbox
      aria-label={t('c:select_all')}
      tabIndex={tabIndex}
      indeterminate={indeterminate}
      checked={checked}
      onChange={(next) => onChange(indeterminate ? false : next)}
    />
  );
}

function useHeaderCheckbox() {
  const checkbox = use(HeaderCheckboxContext);
  if (!checkbox) throw new Error('The checkbox column renders its header only inside a grid header');
  return checkbox;
}

function RowCheckboxCell({ name, tabIndex }: { name: unknown; tabIndex: number }) {
  const { t } = useTranslation();
  const { checked, disabled, onChange } = useRowCheckbox();

  return (
    <RenderCheckbox
      aria-label={typeof name === 'string' && name ? `${name}: ${t('c:select')}` : t('c:select')}
      {...{ tabIndex, disabled, checked, onChange }}
    />
  );
}

function useRowCheckbox() {
  const checkbox = use(RowCheckboxContext);
  if (!checkbox) throw new Error('The checkbox column renders its cells only inside a grid row');
  return checkbox;
}

interface RowCheckboxesArgs<TRow> {
  rows: readonly TRow[];
  rowKeyGetter: (row: TRow) => string;
  columns: readonly CalculatedColumn<TRow>[];
  selection: GridSelection | undefined;
  isRowSelectionDisabled: ((row: TRow) => boolean) | undefined;
}

/** Row selection by the checkbox column; a Shift-click also sets the rows between it and the row clicked before. */
export function useRowCheckboxes<TRow>({ rows, rowKeyGetter, columns, selection, isRowSelectionDisabled }: RowCheckboxesArgs<TRow>) {
  // The row a Shift-click extends from, by key: its index changes when the rows sort or filter.
  const [anchorKey, setAnchorKey] = useState<string | null>(null);

  const isSelectable = selection !== undefined && columns.some((column) => column.key === checkboxColumnKey);
  const isDisabled = (row: TRow) => isRowSelectionDisabled?.(row) === true;
  const isRowSelected = (rowKey: string) => isSelectable && selection.rowKeys.has(rowKey);

  const setChecked = (targets: readonly TRow[], checked: boolean) => {
    if (!isSelectable) return;
    const next = new Set(selection.rowKeys);
    for (const row of targets) {
      if (isDisabled(row)) continue;
      if (checked) next.add(rowKeyGetter(row));
      else next.delete(rowKeyGetter(row));
    }
    selection.onChange(next);
  };

  const selectRow = useLatestCallback((row: TRow, checked: boolean, isShiftClick: boolean) => {
    if (!isSelectable || isDisabled(row)) return;
    const rowIdx = rows.indexOf(row);
    const anchorIdx = isShiftClick && anchorKey !== null ? rows.findIndex((candidate) => rowKeyGetter(candidate) === anchorKey) : -1;
    setAnchorKey(rowKeyGetter(row));
    // The anchor row keeps its state
    if (anchorIdx === -1 || anchorIdx === rowIdx) setChecked([row], checked);
    else setChecked(anchorIdx < rowIdx ? rows.slice(anchorIdx + 1, rowIdx + 1) : rows.slice(rowIdx, anchorIdx), checked);
  });

  const selectAll = useLatestCallback((checked: boolean) => setChecked(rows, checked));

  let hasSelectedRow = false;
  let hasUnselectedRow = false;
  if (isSelectable && selection.rowKeys.size > 0) {
    for (const row of rows) {
      if (selection.rowKeys.has(rowKeyGetter(row))) hasSelectedRow = true;
      else hasUnselectedRow = true;
      if (hasSelectedRow && hasUnselectedRow) break;
    }
  }
  const header: HeaderCheckbox = {
    checked: hasSelectedRow && !hasUnselectedRow,
    indeterminate: hasSelectedRow && hasUnselectedRow,
    onChange: selectAll,
  };

  return { isSelectable, isRowSelected, isDisabled, selectRow, header };
}
