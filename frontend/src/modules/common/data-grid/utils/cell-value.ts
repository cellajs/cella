// review:unreviewed

import { isRecord } from 'shared/utils/as-record';

/** The row's field under a column key: undefined when the key matches no field, as a column with its own `renderCell` may. */
export const cellValue = (row: unknown, key: string): unknown => (isRecord(row) ? row[key] : undefined);
