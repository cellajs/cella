// review:unreviewed

import { Dexie } from 'dexie';
import type { Attachment } from 'sdk';
import { appConfig } from 'shared';
import { attachmentsDb, type DownloadQueueEntry, type DownloadStatus } from '~/modules/attachment/offline/attachments-db';

/**
 * Counts an attempt only when the row was `pending`: two tabs that claim it together count one.
 * @param fileReplacedAt The stamp of the file a download ended for: an entry queued again for a later file stays as it is.
 */
async function transition(id: string, to: DownloadStatus, fileReplacedAt?: string | null): Promise<void> {
  try {
    await attachmentsDb.downloadQueue.update(id, (entry) => {
      if (fileReplacedAt !== undefined && (entry.fileReplacedAt ?? null) !== fileReplacedAt) return;
      if (to === 'downloading' && entry.status === 'pending') entry.attempts += 1;
      entry.status = to;
    });
  } catch (error) {
    console.error(`[DownloadQueue] Failed to transition ${id} to ${to}:`, error);
  }
}

/** Adds each attachment once per file: the table keeps finished rows as the dedupe registry, and a replaced file is queued again. */
async function enqueue(attachments: Attachment[], organizationId: string): Promise<void> {
  if (!attachments.length) return;

  const config = appConfig.localBlobStorage;
  if (!config.enabled) return;

  try {
    const ids = attachments.map((attachment) => attachment.id);

    const existingEntries = await attachmentsDb.downloadQueue.where('id').anyOf(ids).toArray();
    const existingById = new Map(existingEntries.map((entry) => [entry.id, entry]));

    const newEntries: DownloadQueueEntry[] = [];
    const revivedIds: string[] = [];
    const replaced: Attachment[] = [];

    for (const attachment of attachments) {
      const existing = existingById.get(attachment.id);

      if (existing) {
        if ((existing.fileReplacedAt ?? null) !== attachment.fileReplacedAt) replaced.push(attachment);
        else if (existing.status === 'failed' && existing.attempts < config.downloadRetryAttempts) revivedIds.push(attachment.id);
        continue;
      }

      newEntries.push({
        id: attachment.id,
        organizationId,
        priority: calculatePriority(attachment),
        status: 'pending',
        queuedAt: new Date(),
        attempts: 0,
        fileReplacedAt: attachment.fileReplacedAt,
      });
    }

    if (newEntries.length > 0) await addNew(newEntries);

    for (const { id, fileReplacedAt } of replaced) {
      await attachmentsDb.downloadQueue.update(id, { status: 'pending', attempts: 0, queuedAt: new Date(), fileReplacedAt });
    }

    if (revivedIds.length > 0) {
      await attachmentsDb.downloadQueue.where('id').anyOf(revivedIds).modify({ status: 'pending' });
      console.debug(`[DownloadQueue] Revived ${revivedIds.length} entries for re-download`);
    }
  } catch (error) {
    console.error('[DownloadQueue] Failed to enqueue:', error);
  }
}

/** Tolerates keys an overlapping `enqueue` added after the lookup: the existing row is the dedupe outcome. */
async function addNew(entries: DownloadQueueEntry[]): Promise<void> {
  try {
    await attachmentsDb.downloadQueue.bulkAdd(entries);
  } catch (error) {
    // Outside a transaction bulkAdd keeps the rows that succeeded, so only a non-duplicate failure is a real error.
    if (!(error instanceof Dexie.BulkError) || error.failures.some((failure) => failure.name !== 'ConstraintError')) throw error;
  }
}

async function remove(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await attachmentsDb.downloadQueue.where('id').anyOf(ids).delete();
  } catch (error) {
    console.error('[DownloadQueue] Failed to remove entries:', error);
  }
}

/** Newest first: the offline budget keeps the newest attachments. */
const calculatePriority = (attachment: Attachment): number => -Date.parse(attachment.createdAt);

/** Sends finished entries back to `pending` when the offline tier grows: they lack the variants it adds. */
async function reviveDownloaded(): Promise<void> {
  try {
    await attachmentsDb.downloadQueue.filter((entry) => entry.status === 'downloaded').modify({ status: 'pending' });
  } catch (error) {
    console.error('[DownloadQueue] Failed to revive downloaded entries:', error);
  }
}

export const downloadQueue = { enqueue, transition, remove, reviveDownloaded };
