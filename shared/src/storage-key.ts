// review:unreviewed

import { appConfig } from './config-builder/app-config.ts';
import { isOrganizationKey } from './documents/media-ref.ts';
import { isUuid } from './utils/entity-id.ts';

/** A browser-created blob URL in canonical form, with no dot segment, userinfo or query riding along. */
const isLocalBlobUrl = (key: string): boolean => {
  if (!key.startsWith('blob:')) return false;
  try {
    const url = new URL(key.slice('blob:'.length));
    return (url.protocol === 'http:' || url.protocol === 'https:') && isUuid(url.pathname.slice(1)) && key === `blob:${url.origin}${url.pathname}`;
  } catch {
    return false;
  }
};

/** Offline uploads hold a local blob URL or empty string until synced; neither identifies a stored object. */
export const isLocalStorageKey = (key: string) => key === '' || isLocalBlobUrl(key);

/** What every reader of an attachment's file takes: a link holds no `original`. */
interface StoredKeys extends Partial<Record<string, unknown>> {
  original?: string;
}

/** Whether an attachment's file reached storage: false for an upload only its uploader's device holds, and for a link. */
export const hasCloudFile = (keys: StoredKeys) => keys.original !== undefined && !isLocalStorageKey(keys.original);

/** Whether an attachment's file waits on its uploader's device; a link has no file to wait for. */
export const hasLocalFile = (keys: StoredKeys) => keys.original !== undefined && isLocalStorageKey(keys.original);

/**
 * Whether the presign boundary may sign `key` in `bucketName` for a row of `organizationId`.
 * The file purge deletes only such keys: a shared seed object is never deleted with a row.
 */
export const isSignableKey = (key: string, bucketName: string, organizationId: string): boolean =>
  [appConfig.s3.privateBucketName, appConfig.s3.publicBucketName].includes(bucketName) &&
  !isLocalStorageKey(key) &&
  isOrganizationKey(key, organizationId);

/** The stored key of an attachment's `variant`, falling back to the original for a variant not generated; empty for a link. */
export const variantKeyOf = (keys: StoredKeys, variant: string): string => {
  const key = keys[variant];
  return typeof key === 'string' ? key : (keys.original ?? '');
};

/** Whether the server signs an attachment's `variant`: the one test of what an export can pack, on both sides. */
export const isSignableFile = (attachment: { keys: StoredKeys; bucketName: string; organizationId: string }, variant: string): boolean =>
  isSignableKey(variantKeyOf(attachment.keys, variant), attachment.bucketName, attachment.organizationId);
