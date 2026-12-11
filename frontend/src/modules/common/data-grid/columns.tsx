// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { RenderCheckbox } from './cell-renderers';
import { useHeaderRowSelection, useRowSelection } from './hooks/use-row-selection';
import type { Column, RenderCellProps, RenderHeaderCellProps } from './types';

export const selectColumnKey = 'rdg-select-column';

function HeaderRenderer(props: RenderHeaderCellProps<unknown>) {
  const { t } = useTranslation();
  const { isIndeterminate, isRowSelected, onRowSelectionChange } = useHeaderRowSelection();

  return (
    <RenderCheckbox
      aria-label={t('c:select_all')}
      tabIndex={props.tabIndex}
      indeterminate={isIndeterminate}
      checked={isRowSelected}
      onChange={(checked) => onRowSelectionChange({ checked: isIndeterminate ? false : checked })}
    />
  );
}

function SelectFormatter(props: RenderCellProps<unknown>) {
  const { t } = useTranslation();
  const { isRowSelectionDisabled, isRowSelected, onRowSelectionChange } = useRowSelection();

  return (
    <RenderCheckbox
      aria-label={t('c:select')}
      tabIndex={props.tabIndex}
      disabled={isRowSelectionDisabled}
      checked={isRowSelected}
      onChange={(checked, isShiftClick) => onRowSelectionChange({ row: props.row, checked, isShiftClick })}
    />
  );
}

// biome-ignore lint/suspicious/noExplicitAny: SelectColumn is row-shape agnostic; consumers narrow via Column<Row, SR>.
export const SelectColumn: Column<any, any> = {
  key: selectColumnKey,
  name: '',
  width: 35,
  minWidth: 35,
  maxWidth: 35,
  // The checkbox draws its own ring
  cellClass: 'rdg-cell-checkbox focus-ring:has-focus:outline-hidden',
  headerCellClass: 'rdg-cell-checkbox focus-ring:has-focus-visible:outline-hidden',
  renderHeaderCell: (props) => <HeaderRenderer {...props} />,
  renderCell: (props) => <SelectFormatter {...props} />,
};
