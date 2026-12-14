// review status:unreviewed

import { isOrganizationKey } from 'shared/documents/media-ref';
import { isLocalStorageKey } from 'shared/storage-key';
import type { AttachmentKeys } from '#/modules/attachment/attachment-schema';

/**
 * Whether every key lies under the uploader's prefix `<organizationId>/<userId>`, or is local when `allowLocal` is set.
 * The backend signs the client's keys: a key outside the prefix would hand out another member's or tenant's object.
 */
export function namesUploaderStorage(keys: AttachmentKeys, organizationId: string, userId: string, { allowLocal = false } = {}): boolean {
  const prefix = `${organizationId}/${userId}`;
  return Object.values(keys).every((key) => key === undefined || (allowLocal && isLocalStorageKey(key)) || isOrganizationKey(key, prefix));
}
