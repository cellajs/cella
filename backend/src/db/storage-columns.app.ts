/**
 * The columns that name stored files of each app entity table whose shape is neither an attachment's (`bucket_name` plus
 * `keys`, which `storage-columns.ts` reads off the table) nor an image URL, by table name (pinned; apps list theirs). The
 * delete trigger then queues them, and the cleanup job deletes their files only once its `storedObjectsOf` reads the
 * shape. A leaf: it imports nothing.
 */
export const appStorageColumns: Readonly<Record<string, readonly string[]>> = {};
