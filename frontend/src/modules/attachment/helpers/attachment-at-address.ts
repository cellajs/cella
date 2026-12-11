// review status:unreviewed

import { isOrganizationKey, mediaStorageOrigins } from 'shared/documents/media-ref';
import { isOriginIn } from 'shared/utils/url-origin';
import { attachmentStorage } from '~/modules/attachment/offline/storage-service';
import { findAttachmentInCache } from '~/modules/attachment/query';

const storageKey = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname).replace(/^\//, '');
  } catch {
    return undefined;
  }
};

/** Id of the cached attachment of `organizationId` that a signed storage URL or this page's blob URL shows. */
export const attachmentAtAddress = (url: string, organizationId: string | null | undefined): string | undefined => {
  if (!organizationId) return undefined;
  if (/^blob:/i.test(url)) {
    const id = attachmentStorage.attachmentOfSharedBlobUrl(url);
    return id && findAttachmentInCache(id)?.organizationId === organizationId ? id : undefined;
  }
  const key = isOriginIn(url, mediaStorageOrigins()) ? storageKey(url) : undefined;
  if (!key || !isOrganizationKey(key, organizationId)) return undefined;
  return findAttachmentInCache(
    (attachment) =>
      attachment.organizationId === organizationId && Object.values(attachment.keys).some((stored) => stored?.replace(/^\//, '') === key),
  )?.id;
};
