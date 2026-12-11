// review status:unreviewed

import type { BaseProps, JsxEmailComponent } from '../../renderer/types.js';

export interface ColumnProps extends BaseProps<'td'> {}

export const Column: JsxEmailComponent<ColumnProps> = ({ children, style, ...props }) => (
  <td {...props} style={style}>
    {children}
  </td>
);

Column.displayName = 'Column';
