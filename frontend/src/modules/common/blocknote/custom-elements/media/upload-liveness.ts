// review:unreviewed

import i18n from 'i18next';
import { useEffect, useState } from 'react';
import { type PendingUpload, pendingUploadMessage } from '~/modules/attachment/helpers/pending-uploads';
import { type Uploader, uploadStartOf } from '~/modules/common/blocknote/uploads/media-uploads-extension';

// Presence comes late or not at all, e.g. over HTTP or while a socket joins or reconnects.
const unclaimedGraceMs = 5_000;
// An upload ends within its 5-minute timeout, which starts after its token request
const uploadWindowMs = 6 * 60_000;

// An uploader on HTTP claims nothing this editor sees: a block never claimed waits until its upload could have ended.
const unclaimedWaitMs = (blockId: string, claimedBefore: boolean) => {
  const startedAt = claimedBefore ? null : uploadStartOf(blockId);
  if (startedAt === null) return unclaimedGraceMs;
  return Math.max(unclaimedGraceMs, uploadWindowMs - Math.max(0, Date.now() - startedAt));
};

export function useUnclaimedFor(unclaimed: boolean, blockId: string, claimedBefore: boolean) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!unclaimed) return;
    const timer = setTimeout(() => setSettled(true), unclaimedWaitMs(blockId, claimedBefore));
    return () => {
      clearTimeout(timer);
      setSettled(false);
    };
  }, [unclaimed, blockId, claimedBefore]);
  return unclaimed && settled;
}

export const uploaderNote = (uploader: Uploader) => {
  if (uploader.by === 'you') return i18n.t('c:uploading_on_your_other_device');
  return uploader.by === 'colleague' && uploader.name ? i18n.t('c:uploading_on_device', { name: uploader.name }) : undefined;
};

/** Whose device holds a file not yet in the cloud. */
export const pendingText = (pending: PendingUpload) => {
  const { key, params } = pendingUploadMessage(pending);
  return i18n.t(key, params);
};
