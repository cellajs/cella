// review:unreviewed

/**
 * The only stream signal types the API sends.
 * An app adds its own with `declare module 'shared/sync/stream-signal-types'`.
 * The wire schema, handler registry and stored versions stay open to any string: an older browser tab must accept unknown types.
 */
export interface StreamSignalTypes {
  'channel.deleted': true;
  'channel.updated': true;
  'membership.changed': true;
  'notification.created': true;
  'notification.read': true;
}

export type StreamSignalType = keyof StreamSignalTypes;
