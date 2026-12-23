// review:unreviewed

import { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import { baseDb } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import type { BackendQueue } from '#/lib/module';
import { deleteStoredObjects, isObjectStorageConfigured, listStoredPrefix } from '#/lib/object-storage';
import { getPgBoss } from '#/lib/pg-boss';
import { findNamedFileKeys, findNamedImageKeys } from '#/modules/entities/entities-queries';
import { organizationsTable } from '#/modules/organization/organization-db';
import { getIsoDate, isoDateIn } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const dbCtx = { var: { db: baseDb } };

const unusedPeriod = new TimeSpan(appConfig.retention.unusedDays, 'd');

// Wait an extra 2 days beyond `unusedDays` so uploads near the end of the 24h singleton window age out.
const checkAfter = new TimeSpan(appConfig.retention.unusedDays + 2, 'd');

// Job payload identifying an uploader's bucket prefix and start time to scan.
const uploadsSchema = z.object({
  bucketName: z.string(),
  /** Upload prefix granted by the upload token. */
  sub: z.string(),
  organizationId: z.string().nullable(),
  since: z.iso.datetime(),
});

type UnusedUploadsInput = z.infer<typeof uploadsSchema>;

const withoutLeadingSlash = (key: string) => key.replace(/^\/+/, '');

// Returns keys unreferenced by any file row (including tombstones) or any user/channel image column.
async function unnamedKeys(keys: string[], organizationId: string | null): Promise<string[]> {
  // Match both slash variants because stored keys may retain a leading slash dropped in DB rows.
  const spellings = keys.map(withoutLeadingSlash).flatMap((key) => [key, `/${key}`]);
  const files = organizationId
    ? await tenantReadById(organizationId, (db) => findNamedFileKeys({ var: { db } }, { organizationId, keys: spellings, includeTombstones: true }))
    : new Set<string>();
  const named = new Set([...files].map(withoutLeadingSlash));
  const unnamed = keys.filter((key) => !named.has(withoutLeadingSlash(key)));
  const images = await findNamedImageKeys(dbCtx, { keys: unnamed.map(withoutLeadingSlash), holder: 'any' });
  return unnamed.filter((key) => !images.has(withoutLeadingSlash(key)));
}

/**
 * Deletes unreferenced uploads stored since `since` that are older than `appConfig.retention.unusedDays`.
 * @returns Number of objects deleted.
 */
export async function deleteUnusedUploads({ bucketName, sub, organizationId, since }: UnusedUploadsInput): Promise<number> {
  const organization = organizationId
    ? (await baseDb.select({ id: organizationsTable.id }).from(organizationsTable).where(eq(organizationsTable.id, organizationId))).at(0)
    : undefined;
  // Skip if organization was already deleted (its prefix was cleared on deletion).
  if (organizationId && !organization) return 0;

  const from = Date.parse(since);
  const until = Date.now() - unusedPeriod.milliseconds();
  let deleted = 0;
  for (const prefix of [`${sub}/`, `/${sub}/`]) {
    for await (const objects of listStoredPrefix(bucketName, prefix)) {
      const keys = objects.flatMap(({ key, storedAt }) => (storedAt >= from && storedAt < until ? [key] : []));
      const unnamed = await unnamedKeys(keys, organization?.id ?? null);
      await deleteStoredObjects(bucketName, unnamed);
      deleted += unnamed.length;
    }
  }
  if (deleted > 0) log.info('Unused uploads deleted', { bucketName, sub, count: deleted });
  return deleted;
}

export const unusedUploadsQueue = {
  name: 'unused-uploads',
  retryLimit: 5,
  retryDelay: 60 * 60,
  retryBackoff: true,
  handler: async (jobs) => {
    for (const job of jobs) await deleteUnusedUploads(uploadsSchema.parse(job.data));
  },
} satisfies BackendQueue;

/** Schedules a daily unused-upload cleanup job for an upload prefix; logs and swallows queue errors. */
export const scheduleUnusedUploads = async ({ bucketName, sub, organizationId }: Omit<UnusedUploadsInput, 'since'>): Promise<void> => {
  if (!isObjectStorageConfigured()) return;
  try {
    const boss = await getPgBoss('producer');
    const uploads: UnusedUploadsInput = { bucketName, sub, organizationId, since: getIsoDate() };
    const once = { singletonKey: `${bucketName}/${sub}`, singletonSeconds: 24 * 60 * 60 };
    await boss.send(unusedUploadsQueue.name, uploads, { startAfter: isoDateIn(checkAfter), ...once });
  } catch (err) {
    log.warn('Check for unused uploads not scheduled', { bucketName, sub, err });
  }
};
