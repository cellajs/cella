// review:unreviewed

import { DeleteObjectsCommand, HeadObjectCommand, ListObjectsV2Command, NotFound, S3Client } from '@aws-sdk/client-s3';
import { appConfig } from 'shared';
import { chunks } from 'shared/utils/chunks';
import { AppError } from '#/core/app-error';
import { env } from '#/env';

const connectionTimeoutMs = 3000;

/** For one attempt, until the response starts. */
const requestTimeoutMs = 10_000;

/** With both timeouts, 26 seconds at most: a storage check runs inside a transaction that ends after 30 idle seconds by default. */
const maxAttempts = 2;

let s3Client: S3Client | undefined;

/** Whether the backend holds S3 keys: without them it can neither sign, check nor delete stored objects. */
export const isObjectStorageConfigured = (): boolean => !!env.S3_ACCESS_KEY_ID && !!env.S3_ACCESS_KEY_SECRET;

/**
 * Scaleway Object Storage client.
 * @throws AppError 503 when S3 keys are unconfigured for clear deployment diagnostics.
 */
export function getS3Client(): S3Client {
  if (s3Client) return s3Client;

  const { S3_ACCESS_KEY_ID: accessKeyId, S3_ACCESS_KEY_SECRET: secretAccessKey } = env;
  // Blank keys fail in the signer and return an opaque 500.
  if (!accessKeyId || !secretAccessKey) {
    throw new AppError(503, 'server_error', 'error', { message: 'S3 credentials are not configured, cannot reach stored objects' });
  }

  s3Client = new S3Client({
    region: appConfig.s3.region,
    endpoint: `https://${appConfig.s3.host}`,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts,
    // Without `throwOnRequestTimeout` a request past its timeout only logs a warning.
    requestHandler: { connectionTimeout: connectionTimeoutMs, requestTimeout: requestTimeoutMs, throwOnRequestTimeout: true },
  });

  return s3Client;
}

/** The storage key of a public CDN URL, without a leading slash an upload path may keep; null for any other URL. */
export function publicKeyOf(url: string): string | null {
  const base = `${appConfig.s3.publicCDNUrl}/`;
  return url.startsWith(base) ? url.slice(base.length).replace(/^\/+/, '') : null;
}

/** Size in bytes of the object stored under `key`, or null when the bucket holds none. */
export async function storedObjectSize(bucketName: string, key: string): Promise<number | null> {
  try {
    const head = await getS3Client().send(new HeadObjectCommand({ Bucket: bucketName, Key: key }));
    return head.ContentLength ?? 0;
  } catch (error) {
    if (error instanceof NotFound) return null;
    throw error;
  }
}

/** DeleteObjects takes at most this many keys per request. */
const deleteBatchSize = 1000;

/**
 * Deletes the objects under `keys`; a key the bucket does not hold counts as deleted.
 * The upload buckets are versioned: the bytes stay until the bucket's noncurrent-version expiry.
 * @throws When the request fails or the bucket rejects any key.
 */
export async function deleteStoredObjects(bucketName: string, keys: string[]): Promise<void> {
  for (const batch of chunks(keys, deleteBatchSize)) {
    const result = await getS3Client().send(
      new DeleteObjectsCommand({ Bucket: bucketName, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }),
    );
    const failed = result.Errors ?? [];
    if (failed.length > 0) {
      throw new Error(`Object storage rejected ${failed.length} of ${batch.length} deletes in ${bucketName}: ${failed[0].Code} ${failed[0].Key}`);
    }
  }
}

interface StoredObject {
  key: string;
  /** When the object was last written, in milliseconds. */
  storedAt: number;
}

/** Every object whose key starts with `prefix`, in pages of at most 1,000. */
export async function* listStoredPrefix(bucketName: string, prefix: string): AsyncGenerator<StoredObject[]> {
  let ContinuationToken: string | undefined;
  do {
    const page = await getS3Client().send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix, ContinuationToken }));
    yield (page.Contents ?? []).flatMap(({ Key, LastModified }) => (Key && LastModified ? [{ key: Key, storedAt: LastModified.getTime() }] : []));
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
}

/**
 * Deletes every object whose key starts with `prefix`.
 * @returns The number of objects deleted; 0 when nothing is stored under the prefix.
 */
export async function deleteStoredPrefix(bucketName: string, prefix: string): Promise<number> {
  let deleted = 0;
  for await (const objects of listStoredPrefix(bucketName, prefix)) {
    await deleteStoredObjects(
      bucketName,
      objects.map(({ key }) => key),
    );
    deleted += objects.length;
  }
  return deleted;
}
