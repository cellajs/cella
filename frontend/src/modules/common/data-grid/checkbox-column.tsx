// review:unreviewed

import { createContext, use, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { RenderCheckbox } from '~/modules/common/data-grid/cell-renderers/render-checkbox';
import type { CalculatedColumn, Column } from '~/modules/common/data-grid/types';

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

function useRowCheckbox() {
  const checkbox = use(RowCheckboxContext);
  if (!checkbox) throw new Error('The checkbox column renders its cells only inside a grid row');
  return checkbox;
}

function useHeaderCheckbox() {
  const checkbox = use(HeaderCheckboxContext);
  if (!checkbox) throw new Error('The checkbox column renders its header only inside a grid header');
  return checkbox;
}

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

function RowCheckboxCell({ tabIndex }: { tabIndex: number }) {
  const { t } = useTranslation();
  const { checked, disabled, onChange } = useRowCheckbox();

  return <RenderCheckbox aria-label={t('c:select')} tabIndex={tabIndex} disabled={disabled} checked={checked} onChange={onChange} />;
}

/** Rows are selectable only while this column is visible: its breakpoint decides where selection works. */
export const checkboxColumn = <TRow,>(): Column<TRow> => ({
  key: checkboxColumnKey,
  name: '',
  width: 35,
  minWidth: 35,
  maxWidth: 35,
  minBreakpoint: 'sm',
  // The checkbox draws its own ring
  cellClass: 'focus-ring:has-focus:outline-hidden',
  headerCellClass: 'focus-ring:has-focus-visible:outline-hidden',
  renderHeaderCell: ({ tabIndex }) => <HeaderCheckboxCell tabIndex={tabIndex} />,
  renderCell: ({ tabIndex }) => <RowCheckboxCell tabIndex={tabIndex} />,
});

interface RowCheckboxesArgs<TRow> {
  rows: readonly TRow[];
  rowKeyGetter: (row: TRow) => string;
  columns: readonly CalculatedColumn<TRow>[];
  selectedRows: ReadonlySet<string> | undefined;
  onSelectedRowsChange: ((selectedRows: Set<string>) => void) | undefined;
  isRowSelectionDisabled: ((row: TRow) => boolean) | undefined;
}

/** Row selection by the checkbox column; a Shift-click also sets the rows between it and the row clicked before. */
export function useRowCheckboxes<TRow>({
  rows,
  rowKeyGetter,
  columns,
  selectedRows,
  onSelectedRowsChange,
  isRowSelectionDisabled,
}: RowCheckboxesArgs<TRow>) {
  // The row a Shift-click extends from, by key: its index changes when the rows sort or filter.
  const [anchorKey, setAnchorKey] = useState<string | null>(null);

  const isSelectable = selectedRows !== undefined && onSelectedRowsChange !== undefined && columns.some((column) => column.key === checkboxColumnKey);
  const isDisabled = (row: TRow) => isRowSelectionDisabled?.(row) === true;
  const isRowSelected = (rowKey: string) => isSelectable && selectedRows.has(rowKey);

  const setChecked = (targets: readonly TRow[], checked: boolean) => {
    if (!isSelectable) return;
    const next = new Set(selectedRows);
    for (const row of targets) {
      if (isDisabled(row)) continue;
      if (checked) next.add(rowKeyGetter(row));
      else next.delete(rowKeyGetter(row));
    }
    onSelectedRowsChange(next);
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
  if (isSelectable && selectedRows.size > 0) {
    for (const row of rows) {
      if (selectedRows.has(rowKeyGetter(row))) hasSelectedRow = true;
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
