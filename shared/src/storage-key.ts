import { appConfig } from './config-builder/app-config.ts';
import { isOrganizationKey } from './documents/media-ref.ts';
import { isUuid } from './utils/entity-id.ts';

/**
 * A local blob URL as a browser mints it for a file not yet uploaded: `blob:`, an http(s) origin and a UUID path, in
 * canonical form, so no dot segment, userinfo or query rides along. It names no stored object.
 */
const isLocalBlobUrl = (key: string): boolean => {
  if (!key.startsWith('blob:')) return false;
  try {
    const url = new URL(key.slice('blob:'.length));
    return (url.protocol === 'http:' || url.protocol === 'https:') && isUuid(url.pathname.slice(1)) && key === `blob:${url.origin}${url.pathname}`;
  } catch {
    return false;
  }
};

/** An offline upload keeps its local blob URL, or nothing, until it syncs: neither names a stored object. */
export const isLocalStorageKey = (key: string) => key === '' || isLocalBlobUrl(key);

/** Whether an attachment's file reached storage; until it does, only the uploader's device holds it. */
export const hasCloudFile = (keys: { original: string }) => !isLocalStorageKey(keys.original);

/**
 * Whether the presign boundary may sign `key` in `bucketName` for a row of `organizationId`: only a stored key under the
 * organization's prefix in an app bucket. The file purge deletes only such keys: a shared seed object is never removed
 * with a row.
 */
export const isSignableKey = (key: string, bucketName: string, organizationId: string): boolean =>
  [appConfig.s3.privateBucketName, appConfig.s3.publicBucketName].includes(bucketName) &&
  !isLocalStorageKey(key) &&
  isOrganizationKey(key, organizationId);

type StoredKeys = { original: string } & Partial<Record<string, unknown>>;

/** The stored key of an attachment's `variant`: the original where the row has none, as for a variant not generated. */
export const variantKeyOf = (keys: StoredKeys, variant: string): string => {
  const key = keys[variant];
  return typeof key === 'string' ? key : keys.original;
};

/** Whether the server signs an attachment's `variant`: the one test of what an export can pack, on both sides. */
export const isSignableFile = (attachment: { keys: StoredKeys; bucketName: string; organizationId: string }, variant: string): boolean =>
  isSignableKey(variantKeyOf(attachment.keys, variant), attachment.bucketName, attachment.organizationId);
