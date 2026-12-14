// review:unreviewed

import type { Attachment } from 'sdk';
import { attachmentIdOf } from 'shared/documents/text-from-block';
import { hasCloudFile } from 'shared/storage-key';
import type { TKey } from '~/lib/i18n-locales';
import { userStore } from '~/modules/user/user-store';
import { getFirstName } from '~/utils/get-first-name';

/** A file not in storage yet, seen from a device that does not hold it. */
export interface PendingUpload {
  uploader: Attachment['createdBy'];
}

/** The attachment's file is only on its uploader's device: nothing to retry until it uploads. */
export class PendingUploadError extends Error {
  readonly attachmentId: string;

  constructor(attachmentId: string) {
    super(`Attachment ${attachmentId} is not uploaded yet`);
    this.name = 'PendingUploadError';
    this.attachmentId = attachmentId;
  }
}

export const isPendingUpload = (attachment: Pick<Attachment, 'keys'>) => !hasCloudFile(attachment.keys);

const pendingUploads = new Map<string, PendingUpload>();
const listeners = new Set<() => void>();

export const markPendingUpload = (attachmentId: string, uploader: Attachment['createdBy']): void => {
  pendingUploads.set(attachmentId, { uploader });
};

export const getPendingUpload = (attachmentId: string) => pendingUploads.get(attachmentId);

export const getBlockPendingUpload = (props: { attachmentId?: unknown; url?: unknown }) => {
  const attachmentId = attachmentIdOf(props);
  return attachmentId ? pendingUploads.get(attachmentId) : undefined;
};

export const clearStoredUploads = (isStored: (attachmentId: string) => boolean): void => {
  let cleared = false;
  for (const id of pendingUploads.keys()) {
    if (!isStored(id)) continue;
    pendingUploads.delete(id);
    cleared = true;
  }
  if (cleared) for (const listener of listeners) listener();
};

export const hasPendingUploads = () => pendingUploads.size > 0;

/** Called when any pending attachment's file arrives in storage. */
export const subscribePendingUploads = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const pendingUploadMessage = ({ uploader }: PendingUpload): { key: TKey; params?: { name: string } } => {
  if (uploader && uploader.id === userStore.getState().user?.id) return { key: 'c:only_on_your_other_device' };
  const name = getFirstName(uploader?.name);
  return name ? { key: 'c:only_on_device', params: { name } } : { key: 'c:not_uploaded_yet' };
};
