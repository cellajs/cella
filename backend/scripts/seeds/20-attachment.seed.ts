// review:unreviewed

import { faker } from '@faker-js/faker';
import { appConfig, isSwitchOn } from 'shared';
import { deriveDescription } from 'shared/documents/derive-description-core';
import { getSeedDb } from '#/db/db';
import { mockStx, mockUuid, withFakerSeed } from '#/mocks';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { type AttachmentSeedHome, seedAttachmentHomes } from '#/modules/attachment/attachment-seed-homes.app';
import { organizationsTable } from '#/modules/organization/organization-db';
import { noteSpinnerWarning, startSpinner, succeedSpinner, warnSpinner } from '#/utils/console';
import { defaultAdminUser } from '../fixtures';
import type { SeedScript } from '../types';
import { textDescription } from './description-document';
import { type SeedAsset, seedAssets } from './seed-assets';

const db = getSeedDb();

/** Paragraphs by seed filename; an asset missing here seeds a null description, for the empty editor state. */
const seedDescriptions: Record<string, string[]> = {
  'cella-members.csv': [
    'Member export from the organization settings page, used to check the CSV import round trip.',
    'Columns: name, email, role, joined. The header row is required by the importer.',
  ],
  'cella-notes.txt': ['Release notes draft for the next minor. Keep the plain-text version until the changelog is generated.'],
  'cella-org-page.webp': ['Screenshot of the organization page in the light theme, taken at 1440 px wide.'],
};

const isAttachmentSeeded = async () => {
  const rows = await db.select().from(attachmentsTable).limit(1);
  return rows.length > 0;
};

/** A warning only: an offline seed still completes. */
const warnWhenAssetsUnreachable = async () => {
  const key = seedAssets[0]?.keys.original;
  if (!key) return;
  const url = `${appConfig.s3.publicCDNUrl}/${key}`;
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(3000) });
    if (!res.ok) noteSpinnerWarning(`Seed assets not reachable (HTTP ${res.status} on ${url}); run pnpm --filter backend seed:assets --check`);
  } catch {
    noteSpinnerWarning(`Seed assets not reachable (${url}); attachments will not render until the bucket is`);
  }
};

/** A public-bucket attachment row for a seed asset: any development environment renders it without S3 keys. */
export const seedAttachmentRecord = (
  asset: SeedAsset,
  { tenantId, organizationId, home }: AttachmentSeedHome,
  createdAt: string,
  createdBy: string,
) => {
  const extIndex = asset.filename.lastIndexOf('.');
  const paragraphs = seedDescriptions[asset.filename];
  const description = paragraphs ? textDescription(...paragraphs) : null;
  return {
    id: mockUuid(),
    entityType: 'attachment' as const,
    tenantId,
    organizationId,
    ...home,
    createdAt,
    updatedAt: createdAt,
    // The column defaults to the insert time, which "last post" and the unseen counts read first
    publishedAt: createdAt,
    createdBy,
    updatedBy: createdBy,
    stx: mockStx(),
    description,
    // The update operation derives keywords from the document
    keywords: description ? deriveDescription(description).keywords : '',
    filename: asset.filename,
    name: extIndex > 0 ? asset.filename.slice(0, extIndex) : asset.filename,
    contentType: asset.contentType,
    convertedContentType: asset.convertedContentType,
    size: asset.size,
    keys: asset.keys,
    publicBucket: true,
    bucketName: appConfig.s3.publicBucketName,
  };
};

/** Seeds one attachment row per published seed asset in each organization, round-robin over its homes. */
export const attachmentsSeed = async () => {
  if (!isSwitchOn({ product: 'attachment' })) return console.info('Attachment is switched off → skip seeding attachments');

  const spinner = startSpinner('Seeding attachments...');

  if (await isAttachmentSeeded()) {
    warnSpinner('Attachments table not empty → skip seeding');
    return;
  }

  const organizations = await db.select({ id: organizationsTable.id, tenantId: organizationsTable.tenantId }).from(organizationsTable);

  if (!organizations.length) {
    spinner.fail('No organizations found → run organization seed first');
    return;
  }

  // App-owned: an app homes the seeded rows in its own channels, or returns none to skip.
  const seedHomes = await seedAttachmentHomes(db, organizations);
  if (!seedHomes.length) {
    warnSpinner('No attachment homes from seedAttachmentHomes → skip seeding');
    return;
  }

  await warnWhenAssetsUnreachable();

  let totalCreated = 0;

  for (const [organizationId, homes] of Map.groupBy(seedHomes, (seedHome) => seedHome.organizationId)) {
    const records = seedAssets.map((asset, i) => {
      const seedHome = homes[i % homes.length];
      return withFakerSeed(`attachment:seed:${organizationId}:${Object.values(seedHome.home).join(':')}:${i}`, () =>
        seedAttachmentRecord(asset, seedHome, faker.date.recent({ days: 30 }).toISOString(), defaultAdminUser.id),
      );
    });

    await db.insert(attachmentsTable).values(records).onConflictDoNothing();
    totalCreated += records.length;
  }

  succeedSpinner(`Created ${totalCreated} attachments across ${seedHomes.length} homes`);
};

export const seedConfig: SeedScript = { name: 'attachments', run: attachmentsSeed };
