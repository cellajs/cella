// review status:unreviewed

import { appConfig } from 'shared';
import { isOrganizationKey } from 'shared/documents/media-ref';
import { isLocalStorageKey } from 'shared/storage-key';
import type { AttachmentKeys } from '#/modules/attachment/attachment-schema';

/** The storage key of a public CDN URL, without a leading slash an upload path may keep; null for any other URL. */
export function publicKeyOf(url: string): string | null {
  const base = `${appConfig.s3.publicCDNUrl}/`;
  return url.startsWith(base) ? url.slice(base.length).replace(/^\/+/, '') : null;
}

/**
 * Whether every key lies under the uploader's prefix `<organizationId>/<userId>`, or is local when `allowLocal` is set.
 * The backend signs the client's keys: a key outside the prefix would hand out another member's or tenant's object.
 */
export function namesUploaderStorage(keys: AttachmentKeys, organizationId: string, userId: string, { allowLocal = false } = {}): boolean {
  const prefix = `${organizationId}/${userId}`;
  return Object.values(keys).every((key) => key === undefined || (allowLocal && isLocalStorageKey(key)) || isOrganizationKey(key, prefix));
}
