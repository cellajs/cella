import { faker } from '@faker-js/faker';
import { appConfig, entityIdColumnKey, hierarchy } from 'shared';
import { formatHlc } from 'shared/sync/hlc';
import { servedRow } from '#/db/utils/served-columns';
import {
  generateMockEntityChannelIdColumns,
  mockBatchResponse,
  mockNanoid,
  mockPaginated,
  mockProductColumns,
  mockShareColumns,
  mockStx,
  withFakerSeed,
} from '#/mocks';
import { type AttachmentModel, attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockActorRefs } from '#/schemas/entity-base-mocks';

export const mockAttachment = (key = 'attachment:default'): AttachmentModel =>
  withFakerSeed(key, () => {
    const filename = faker.system.fileName();
    const channelIds = generateMockEntityChannelIdColumns('attachment');
    const product = mockProductColumns('attachment', { name: filename, description: null });

    return {
      ...product,
      publishedAt: product.createdAt,
      publicBucket: false,
      bucketName: 'attachments',
      groupId: null,
      filename,
      contentType: faker.system.mimeType(),
      convertedContentType: null,
      size: faker.number.int({ min: 1000, max: 10_000_000 }),
      keys: { original: `uploads/${mockNanoid()}/${filename}` },
      number: 0,
      ...mockShareColumns(),
      ...channelIds,
    };
  });

/** Attachment wire response with its writer ids resolved to actor references. */
export const mockAttachmentResponse = (key = 'attachment:default') => {
  const attachment = servedRow(attachmentsTable, mockAttachment(key));
  return {
    ...attachment,
    ...mockActorRefs(attachment, key),
    number: withFakerSeed(`${key}:number`, () => faker.number.int({ min: 1, max: 999 })),
    deletedBy: null,
  };
};

export const mockPaginatedAttachmentsResponse = (count = 2) => mockPaginated(mockAttachmentResponse, count);

export const mockBatchAttachmentsResponse = (count = 2) => mockBatchResponse(mockAttachmentResponse, count);

/** One signed download URL as `presignAttachmentUrls` returns it. The signature is truncated, and the ungenerated variant resolves to the original key. */
const mockPresignedUrlItem = (key = 'attachment:default') => {
  const attachment = mockAttachment(key);
  return {
    attachmentId: attachment.id,
    variant: 'thumbnail' as const,
    url: `https://${attachment.bucketName}.${appConfig.s3.host}/${attachment.keys.original}?X-Amz-Signature=…`,
  };
};

export const mockPresignedUrlsResponse = (count = 2) => mockBatchResponse(mockPresignedUrlItem, count);

// Request bodies of the routes an API key or access token can call, built from the attachment mock so ids agree.

export const mockCreateAttachmentsBody = () =>
  withFakerSeed('attachment:create-body', () => {
    const attachment = mockAttachment();
    const { id, name, filename, contentType, size, keys } = attachment;
    // Where the hierarchy homes attachments below the organization, the body names that channel (the deepest home).
    const home = hierarchy.possibleHomeChannels('attachment').find((type) => type !== 'organization');
    const placement = home ? { [entityIdColumnKey(home)]: attachment[entityIdColumnKey(home) as keyof AttachmentModel] } : {};
    return [{ id, name, filename, contentType, size, keys, ...placement, stx: mockStx() }];
  });

/** Each changed field carries its HLC timestamp, `millis:counter:sourceHash`. */
export const mockUpdateAttachmentBody = () =>
  withFakerSeed('attachment:update-body', () => {
    const stx = mockStx();
    const fieldTimestamps = { name: formatHlc(1735732800000, 1, stx.sourceId) };
    return { ops: { name: `${mockAttachment().name} (final)` }, stx: { ...stx, fieldTimestamps } };
  });

export const mockBatchUpdateAttachmentsBody = () => [{ id: mockAttachment().id, ...mockUpdateAttachmentBody() }];

export const mockDeleteAttachmentsBody = () =>
  withFakerSeed('attachment:delete-body', () => {
    const { mutationId, sourceId } = mockStx();
    return { ids: [mockAttachment().id], stx: { mutationId, sourceId } };
  });

export const mockPresignedUrlsBody = () => ({ items: [{ attachmentId: mockAttachment().id, variant: 'thumbnail' as const }] });

export const mockLinkAttachmentKeysBody = () => {
  const { keys } = mockAttachment();
  return { keys: { ...keys, thumbnail: `${keys.original}.thumbnail.webp` }, convertedContentType: null };
};
