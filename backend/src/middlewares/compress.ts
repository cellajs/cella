// review status:unreviewed

import { promisify } from 'node:util';
import { gzip, zstdCompress } from 'node:zlib';
import type { MiddlewareHandler } from 'hono';
import { COMPRESSIBLE_CONTENT_TYPE_REGEX } from 'hono/compress';
import { parseAccept } from 'hono/utils/accept';

const encoders = { zstd: promisify(zstdCompress), gzip: promisify(gzip) };
const untouchedStatuses = new Set([204, 205, 206, 304]);
const noTransform = /(?:^|,)\s*no-transform\s*(?:,|$)/i;

const acceptedEncoding = (header = '') => {
  const q = Object.fromEntries(parseAccept(header).map((accept) => [accept.type.toLowerCase(), accept.q]));
  return (['zstd', 'gzip'] as const).find((encoding) => (q[encoding] ?? q['*'] ?? 0) > 0);
};

/** Compresses a GET response of 1024 bytes or more with zstd or gzip; a `text/event-stream` is never compressed. */
export const compressResponse: MiddlewareHandler = async (ctx, next) => {
  if (ctx.req.method !== 'GET') return next();
  await next();

  const { status, headers } = ctx.res;
  if (untouchedStatuses.has(status) || headers.has('Content-Encoding') || headers.has('Transfer-Encoding')) return;
  if (!COMPRESSIBLE_CONTENT_TYPE_REGEX.test(headers.get('Content-Type') ?? '') || noTransform.test(headers.get('Cache-Control') ?? '')) return;
  const encoding = acceptedEncoding(ctx.req.header('Accept-Encoding'));
  if (!encoding) return;

  const body = new Uint8Array(await ctx.res.arrayBuffer());
  const compressed = body.byteLength < 1024 ? undefined : await encoders[encoding](body);
  if (compressed) {
    headers.set('Content-Encoding', encoding);
    headers.delete('Content-Length');
    headers.append('Vary', 'Accept-Encoding');
    const etag = headers.get('ETag');
    if (etag?.startsWith('"')) headers.set('ETag', `W/${etag}`);
  }
  // Cleared first: Hono's setter otherwise streams the new body, and node-server cannot write a stream as one buffer.
  ctx.res = undefined;
  ctx.res = new Response(compressed ?? body, { status, headers });
};
