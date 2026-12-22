// review:unreviewed

import { startConnectivity } from '~/lib/connectivity';
import { downloadService } from '~/modules/attachment/offline/download-service';
import { startYjs } from '~/modules/common/yjs/boot';
import { getLocalUserDb, subscribeLocalUserChange } from '~/query/local-user-db';
import { scheduleIdle } from '~/utils/schedule-idle';

/** Ceiling on the idle wait: a browser that never goes idle still starts the upload service. */
const idleTimeoutMs = 5000;

/** Starts the offline services for the page's lifetime: stored Yjs edits, offline files and the connectivity probe. */
export function initOfflineServices(): void {
  startYjs();
  downloadService.start();
  startConnectivity();

  // Waits for a user's database, then idle: importing @uppy/core competes with the chunks the first render needs.
  let idle: number | undefined;
  const scheduleUploads = () => {
    if (idle !== undefined || !getLocalUserDb()) return;
    idle = scheduleIdle(() => {
      import('~/modules/attachment/offline/upload-service')
        .then(({ uploadService }) => uploadService.start())
        .catch((error) => console.error('[UploadService] Failed to load:', error));
    }, idleTimeoutMs);
  };
  scheduleUploads();
  subscribeLocalUserChange(scheduleUploads);
}
