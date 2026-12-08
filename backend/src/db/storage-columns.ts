import { getColumns, getTableName } from 'drizzle-orm';
import { channelTables } from '#/db/channel-tables.app';
import { productTables } from '#/db/product-tables.app';
import { appStorageColumns } from '#/db/storage-columns.app';

/** The image columns of the users table and of every channel table (`channelColumns`): URLs on the public CDN. */
export const imageColumns = ['thumbnail_url', 'banner_url'] as const;

/** An attachment's shape: the bucket and the keys of a stored file's variants. */
const fileColumns = ['bucket_name', 'keys'] as const;

/** Columns of an entity table that name stored files: its delete trigger copies them into `deleted_storage`. */
export const storageColumnsOf = (tableName: string): readonly string[] => {
  if (tableName === 'users' || Object.values(channelTables).some((table) => getTableName(table()) === tableName)) return imageColumns;
  const listed = appStorageColumns[tableName];
  if (listed) return listed;
  const product = Object.values(productTables)
    .map((table) => table())
    .find((table) => getTableName(table) === tableName);
  const columns = product ? Object.values(getColumns(product)).map((column) => column.name) : [];
  return fileColumns.every((column) => columns.includes(column)) ? fileColumns : [];
};
