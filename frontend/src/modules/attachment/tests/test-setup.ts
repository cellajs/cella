// review:unreviewed

import type { Attachment } from 'sdk';
import type { DownloadQueueEntry } from '~/modules/attachment/offline/attachments-db';

export const mockAttachmentAppConfig = {
  slug: 'test',
  localBlobStorage: {
    enabled: true,
    maxFileBytes: 50 * 1024 * 1024,
    maxTotalBytes: 100 * 1024 * 1024,
    allowedContentTypes: [],
    excludedContentTypes: ['video/*'],
    downloadConcurrency: 2,
    downloadRetryAttempts: 3,
    uploadRetryAttempts: 3,
    uploadRetryDelays: [1000, 2000, 3000],
  },
};

export function makeQueueEntry(overrides: Partial<DownloadQueueEntry> = {}): DownloadQueueEntry {
  return {
    id: 'att-1',
    organizationId: 'org-1',
    priority: 1,
    status: 'pending',
    queuedAt: new Date(),
    attempts: 0,
    fileReplacedAt: null,
    ...overrides,
  };
}

/** The fields the download queue and service read; cast: no test reads the rest of the row. */
export function makeAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'att-1',
    entityType: 'attachment',
    organizationId: 'org-1',
    contentType: 'image/png',
    size: 1024,
    keys: { original: 'files/original.png' },
    publicBucket: false,
    fileReplacedAt: null,
    ...overrides,
  } as Attachment;
}
