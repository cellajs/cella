import { createHash } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { getS3Client, storedObjectSize } from '#/lib/object-storage';
import { fetchLink, linkUnavailable } from '#/modules/link-cards/helpers/fetch-link';
import { type ImageHeader, readImageHeader } from '#/modules/link-cards/helpers/image-header';
import type { imageAssetSchema } from '#/modules/link-cards/link-cards-schema';

type ImageAsset = z.infer<typeof imageAssetSchema>;

/** The most an image download reads; a photo straight off a camera often passes the stored cap. */
const downloadMaxBytes = 8 * 1024 * 1024;

/** The most the app stores of one copy. */
const storedMaxBytes = 2 * 1024 * 1024;

/**
 * Stores an image in the public bucket's `<organizationId>/link-cards/` folder under the SHA-256 of its bytes, where
 * uploads never land: they live under `<organizationId>/<userId>`. The same bytes name the same object of an
 * organization, written once, and the organization's purge removes it.
 */
const storeAsset = async (organizationId: string, bytes: Buffer, { contentType, extension, width, height }: ImageHeader): Promise<ImageAsset> => {
  const key = `${organizationId}/link-cards/${createHash('sha256').update(bytes).digest('hex')}.${extension}`;
  const bucket = appConfig.s3.publicBucketName;
  if ((await storedObjectSize(bucket, key)) === null) {
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: bytes,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    });
    await getS3Client().send(command);
  }
  return { url: `${appConfig.mediaAssetOrigin}/${key}`, width, height, contentType };
};

/**
 * Copies an image from another site into the organization's folder of the public bucket (`storeAsset`). Its bytes
 * decide its format, whatever its `Content-Type` or file name says: a JPEG, PNG, GIF or WebP of at most 2 MB.
 * @param organizationId The request's organization, whose storage prefix holds the copy.
 * @param signal Ends the download before its own time limit does.
 * @throws AppError 400 `link_card_unavailable` for an answer other than 200, `not_image` for other bytes, `too_large`
 *   past 2 MB, and what `guardedFetch` throws; 503 without S3 keys.
 */
export const importImage = async (url: string, organizationId: string, signal?: AbortSignal): Promise<ImageAsset> => {
  const { body } = await fetchLink(url, { accept: 'image/*', maxBytes: downloadMaxBytes, signal });
  const image = readImageHeader(body);
  if (!image) throw linkUnavailable('not_image', url);
  if (body.length > storedMaxBytes) throw linkUnavailable('too_large', url);
  return storeAsset(organizationId, body, image);
};
