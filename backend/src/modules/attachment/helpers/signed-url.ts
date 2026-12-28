// review:unreviewed

import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl as s3SignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppError } from '#/core/app-error';
import { getS3Client } from '#/lib/object-storage';

/**
 * Covers the client's 60-minute URL memo and a media session's range requests; a URL outlives a removal by up to this.
 * @public
 */
export const urlLifetimeSeconds = 2 * 60 * 60;

/** A URL signed under a share opens its file at most this long after `~unshare`, a delete or the share's end. */
export const shareUrlLifetimeSeconds = 15 * 60;

/** Types a browser shows without running a page; no `+xml` subtype (SVG included): those render as documents. */
const inlineTypePattern = /^(?:image\/(?:png|jpeg|gif|webp|avif)|(?:audio|video)\/[a-z0-9][a-z0-9.-]*|application\/pdf)$/;

/** `Content-Disposition` with the filename (RFC 6266), plus `filename*` (RFC 8187) when ASCII cannot hold the name. */
function dispositionOf(type: 'inline' | 'attachment', filename: string | null): string {
  if (!filename) return type;
  const ascii = filename.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  if (ascii === filename) return `${type}; filename="${ascii}"`;
  // `'`, `(`, `)` and `*` are no attr-char (RFC 8187), and encodeURIComponent leaves them as they are.
  const encoded = encodeURIComponent(filename.toWellFormed()).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Presigns a download URL with the response type and the filename pinned in the signature.
 * A page the client declared as an image opens as a broken image, never as a page on the bucket's host.
 * @param filename - The name a browser saves the file under; null saves it under its key.
 * @param expiresIn - Seconds the URL lives from `signingDate`.
 * @param signingDate - The moment its lifetime counts from; now when absent.
 * @throws AppError 500 `server_error` for a `blob:` key, which identifies no stored object.
 */
export async function getSignedUrlFromKey(
  Key: string,
  {
    bucketName,
    contentType,
    filename,
    expiresIn = urlLifetimeSeconds,
    signingDate,
  }: { bucketName: string; contentType: string | null; filename: string | null; expiresIn?: number; signingDate?: Date },
): Promise<string> {
  if (Key.startsWith('blob:')) throw new AppError(500, 'server_error', 'error', { message: 'A blob: key identifies no stored object to sign' });

  const type = contentType?.toLowerCase() ?? '';
  const response = inlineTypePattern.test(type)
    ? { ResponseContentDisposition: dispositionOf('inline', filename), ResponseContentType: type }
    : { ResponseContentDisposition: dispositionOf('attachment', filename), ResponseContentType: 'application/octet-stream' };

  return s3SignedUrl(getS3Client(), new GetObjectCommand({ Bucket: bucketName, Key, ...response }), { expiresIn, signingDate });
}

/**
 * Presigns a URL for a server to fetch, typed `application/octet-stream`: a browser downloads it and never renders it.
 * @throws AppError 500 `server_error` for a `blob:` key.
 */
export async function getFetchUrlFromKey(Key: string, bucketName: string): Promise<string> {
  if (Key.startsWith('blob:')) throw new AppError(500, 'server_error', 'error', { message: 'A blob: key identifies no stored object to sign' });
  const command = new GetObjectCommand({ Bucket: bucketName, Key, ResponseContentType: 'application/octet-stream' });
  return s3SignedUrl(getS3Client(), command, { expiresIn: urlLifetimeSeconds });
}
