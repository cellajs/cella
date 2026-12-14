// review status:unreviewed

import { faker } from '@faker-js/faker';
import { appConfig } from 'shared';
import { servedRow } from '#/db/utils/served-columns';
import { generateMockEntityChannelIdColumns, mockListPage, mockProductColumns, mockStx, mockUuid, withFakerSeed } from '#/mocks';
import { type BundleModel, bundlesTable } from '#/modules/bundle/bundle-db';
import { bundleVolumeKey } from '#/modules/bundle/helpers/bundle-storage';
import { mockActorRefs } from '#/schemas/entity-base-mocks';

/** A ready bundle of one volume, as stored. */
export const mockBundle = (key = 'bundle:default'): BundleModel =>
  withFakerSeed(key, () => {
    const name = `${faker.company.name()} export`;
    const product = mockProductColumns('bundle', { name, description: null });
    const channelIds = generateMockEntityChannelIdColumns('bundle');
    const readyAt = new Date(new Date(product.createdAt).getTime() + 2 * 60 * 1000).toISOString();
    const expiresAt = new Date(new Date(readyAt).getTime() + appConfig.retention.bundleDaysAfterReady * 24 * 60 * 60 * 1000).toISOString();
    const fileCount = faker.number.int({ min: 1, max: 40 });
    const bytes = faker.number.int({ min: 10_000, max: 50_000_000 });
    return {
      ...product,
      ...channelIds,
      status: 'ready',
      channel: { entityType: 'organization', id: channelIds.organizationId, name: faker.company.name() },
      volumes: [
        {
          status: 'stored',
          fileCount,
          textCount: faker.number.int({ min: 1, max: 20 }),
          filesMissing: 0,
          bytes,
          failure: null,
          startedAt: product.createdAt,
        },
      ],
      assemblies: {},
      bucketName: appConfig.s3.privateBucketName,
      keys: { '1': bundleVolumeKey({ ...product, ...channelIds }, 1) },
      fileCount,
      filesMissing: 0,
      totalBytes: bytes,
      expiresAt,
    };
  });

/** Bundle wire response with its writer ids resolved to actor references. */
export const mockBundleResponse = (key = 'bundle:default') => {
  const bundle = servedRow(bundlesTable, mockBundle(key));
  return { ...bundle, ...mockActorRefs(bundle, key), deletedBy: null };
};

export const mockBundlesPageResponse = (count = 2) => mockListPage(mockBundleResponse, count);

export const mockCreateBundleBody = () =>
  withFakerSeed('bundle:create-body', () => {
    const { id, name, channel, fileCount, totalBytes } = mockBundle();
    return { id, name, channel: { entityType: channel.entityType, id: channel.id }, volumeCount: 1, fileCount, totalBytes, stx: mockStx() };
  });

export const mockStartBundleVolumeBody = () =>
  withFakerSeed('bundle:start-volume-body', () => ({
    volume: 1,
    files: [{ attachmentId: mockUuid(), path: 'files/report.pdf' }],
    textCount: 2,
    textBytes: 4096,
  }));

export const mockDeleteBundlesBody = () =>
  withFakerSeed('bundle:delete-body', () => {
    const { mutationId, sourceId } = mockStx();
    return { ids: [mockBundle().id], stx: { mutationId, sourceId } };
  });
