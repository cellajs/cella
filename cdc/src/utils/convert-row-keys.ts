// review:unreviewed

import type { CdcRowData, RowData } from '../types';
import { snakeToCamel } from './snake-to-camel';

/**
 * A row image under its table's camelCase property names; a column the schema lacks is converted from its snake_case name.
 * @throws When the row has no string `id`: every captured table has one.
 */
export function convertRowKeys(row: RowData, columnNameMap: Map<string, string>): CdcRowData {
  const result: RowData = {};
  for (const [key, value] of Object.entries(row)) {
    result[columnNameMap.get(key) ?? snakeToCamel(key)] = value;
  }
  if (typeof result.id !== 'string') throw new Error(`convertRowKeys: row missing "id" field`);
  return { ...result, id: result.id };
}
