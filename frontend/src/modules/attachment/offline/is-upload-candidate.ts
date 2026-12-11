// review status:unreviewed

import type { AttachmentBlob } from '~/modules/attachment/offline/attachments-db';

export function isUploadCandidate(
  blob: Pick<AttachmentBlob, 'uploadStatus' | 'uploadAttempts' | 'nextRetryAt'>,
  retryLimit: number,
  now = Date.now(),
): boolean {
  if (blob.uploadStatus === 'pending') return true;
  if (blob.uploadStatus !== 'failed') return false;
  if ((blob.uploadAttempts ?? 0) >= retryLimit) return false;
  return !blob.nextRetryAt || new Date(blob.nextRetryAt).getTime() <= now;
}
