// review:unreviewed

import { getColumns, getTableName } from 'drizzle-orm';
import { toSnakeCase } from 'drizzle-orm/casing';
import { channelTables } from '#/db/channel-tables.app';
import { productTables } from '#/db/product-tables.app';

/** The image fields of a user row and of every channel row (`channelColumns`): URLs on the public CDN. */
export const imageFields = ['thumbnailUrl', 'bannerUrl'] as const;

/** The columns of `imageFields`, named by the snake_case casing their tables use. */
export const imageColumns = imageFields.map(toSnakeCase);

/** An attachment's shape: the bucket and the keys of a stored file's variants. */
const fileColumns = ['bucket_name', 'keys'] as const;

/**
 * Columns of an entity table that name stored files: its delete trigger copies them into `deleted_storage`.
 * A product table names files only in an attachment's shape; a table of neither shape answers none.
 */
export const storageColumnsOf = (tableName: string): readonly string[] => {
  if (tableName === 'users' || Object.values(channelTables).some((table) => getTableName(table()) === tableName)) return imageColumns;
  const product = Object.values(productTables)
    .map((table) => table())
    .find((table) => getTableName(table) === tableName);
  const columns = product ? Object.values(getColumns(product)).map((column) => column.name) : [];
  return fileColumns.every((column) => columns.includes(column)) ? fileColumns : [];
};

/** The stamp a replace moves: a file table that holds it lets a row name another file. */
export const replaceStampColumn = 'file_replaced_at';

/** Whether a file table's rows may name another file after a replace. */
export const holdsReplaceableFiles = (tableName: string): boolean => {
  const product = Object.values(productTables)
    .map((table) => table())
    .find((table) => getTableName(table) === tableName);
  return (
    !!product &&
    storageColumnsOf(tableName) === fileColumns &&
    Object.values(getColumns(product)).some((column) => column.name === replaceStampColumn)
  );
};

/** The product tables whose rows name stored files. */
export const fileTables = (): string[] =>
  Object.values(productTables)
    .map((table) => getTableName(table()))
    .filter((table) => storageColumnsOf(table) === fileColumns);
