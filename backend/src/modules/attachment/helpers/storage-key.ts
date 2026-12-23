// review:unreviewed

import { isOrganizationKey } from 'shared/documents/media-ref';
import { isLocalStorageKey } from 'shared/storage-key';
import { type AttachmentKeys, attachmentVariantSchema } from '#/modules/attachment/attachment-schema';

/**
 * Whether every key lies under the uploader's prefix `<organizationId>/<userId>`, or is local when `allowLocal` is set.
 * The backend signs the client's keys: a key outside the prefix would hand out another member's or tenant's object.
 */
export function liesInUploaderStorage(keys: AttachmentKeys, organizationId: string, userId: string, { allowLocal = false } = {}): boolean {
  const prefix = `${organizationId}/${userId}`;
  return Object.values(keys).every((key) => key === undefined || (allowLocal && isLocalStorageKey(key)) || isOrganizationKey(key, prefix));
}

/** Whether two attachments' keys name the same stored objects, variant by variant. */
export const sameKeys = (a: AttachmentKeys, b: AttachmentKeys): boolean =>
  attachmentVariantSchema.options.every((variant) => (a[variant] ?? null) === (b[variant] ?? null));
