import { getColumns, getTableName } from 'drizzle-orm';
import { channelTables } from '#/db/channel-tables.app';
import { productTables } from '#/db/product-tables.app';
import { appStorageColumns } from '#/db/storage-columns.app';

/** The image columns of the users table and of every channel table (`channelColumns`): URLs on the public CDN. */
export const imageColumns = ['thumbnail_url', 'banner_url'] as const;

/** An attachment's shape: the bucket and the keys of a stored file's variants. */
const fileColumns = ['bucket_name', 'keys'] as const;

/**
 * The columns of an entity table that name stored files, by table name: what its delete trigger copies into
 * `deleted_storage`, from which the cleanup job deletes the files of a row that is gone. A product table with
 * `bucket_name` and `keys` takes both without an entry; another shape is an entry of `storage-columns.app.ts`.
 */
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
