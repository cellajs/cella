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

/** One check covers an uploader's day, and an upload that began at its end may take the next. */
const checkAfter = new TimeSpan(appConfig.retention.unusedDays + 2, 'd');

/** Whose uploads to check: what one person stored in one bucket since `since`, under one organization or under none. */
const uploadsSchema = z.object({
  bucketName: z.string(),
  /** The prefix the upload token allowed. */
  sub: z.string(),
  organizationId: z.string().nullable(),
  since: z.iso.datetime(),
});

type UnusedUploadsInput = z.infer<typeof uploadsSchema>;

const withoutLeadingSlash = (key: string) => key.replace(/^\/+/, '');

/** The keys no row names. A tombstone's file stays, and so does an image on any user or channel: a system admin uploads it for them. */
async function unnamedKeys(keys: string[], tenantId: string | null): Promise<string[]> {
  // A stored key may keep the leading slash of the signed upload path, which the row may have dropped.
  const spellings = keys.map(withoutLeadingSlash).flatMap((key) => [key, `/${key}`]);
  const files = tenantId
    ? await tenantReadById(tenantId, (db) => findNamedFileKeys({ var: { db } }, { tenantId, keys: spellings }), { includeDeleted: true })
    : new Set<string>();
  const named = new Set([...files].map(withoutLeadingSlash));
  const unnamed = keys.filter((key) => !named.has(withoutLeadingSlash(key)));
  const images = await findNamedImageKeys(dbCtx, { keys: unnamed.map(withoutLeadingSlash), holder: 'any' });
  return unnamed.filter((key) => !images.has(withoutLeadingSlash(key)));
}

/**
 * Deletes the uploads no row has named for `appConfig.retention.unusedDays`: a form left unsaved, a tab closed too early.
 * Files stored before `since` stay, whatever names them.
 * @returns The number of files deleted.
 */
export async function deleteUnusedUploads({ bucketName, sub, organizationId, since }: UnusedUploadsInput): Promise<number> {
  const organization = organizationId
    ? (await baseDb.select({ tenantId: organizationsTable.tenantId }).from(organizationsTable).where(eq(organizationsTable.id, organizationId))).at(0)
    : undefined;
  // A removed organization took everything under its prefix with it.
  if (organizationId && !organization) return 0;

  const from = Date.parse(since);
  const until = Date.now() - unusedPeriod.milliseconds();
  let deleted = 0;
  for (const prefix of [`${sub}/`, `/${sub}/`]) {
    for await (const objects of listStoredPrefix(bucketName, prefix)) {
      const keys = objects.flatMap(({ key, storedAt }) => (storedAt >= from && storedAt < until ? [key] : []));
      const unnamed = await unnamedKeys(keys, organization?.tenantId ?? null);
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

/** Schedules the check of what an upload token lets its holder store, once a day per prefix; a job store that refuses is logged, never thrown. */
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
