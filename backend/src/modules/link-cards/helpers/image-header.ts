import type { ImageAssetContentType } from '#/modules/link-cards/link-cards-schema';

/** What the first bytes of a raster image say: the format its signature names and its size in pixels. */
export interface ImageHeader {
  contentType: ImageAssetContentType;
  extension: 'jpg' | 'png' | 'gif' | 'webp';
  width: number;
  height: number;
}

type Size = [width: number, height: number] | null;

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const pngSize = (bytes: Buffer): Size =>
  bytes.length >= 24 && bytes.subarray(0, 8).equals(pngSignature) ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : null;

const gifSize = (bytes: Buffer): Size =>
  bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)) ? [bytes.readUInt16LE(6), bytes.readUInt16LE(8)] : null;

/** A WebP file's canvas from its first chunk: lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`). */
const webpSize = (bytes: Buffer): Size => {
  if (bytes.length < 30 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP') return null;
  const chunk = bytes.toString('latin1', 12, 16);
  if (chunk === 'VP8 ') return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  if (chunk === 'VP8X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
  if (chunk !== 'VP8L') return null;
  const bits = bytes.readUInt32LE(21);
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
};

/** A JPEG file's frame size from its first start-of-frame segment, found by walking the segments ahead of it. */
const jpegSize = (bytes: Buffer): Size => {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    // SOF0 to SOF15 carry the frame size; C4, C8 and CC share the range but are other segments.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
};

const formats = [
  { contentType: 'image/png', extension: 'png', size: pngSize },
  { contentType: 'image/gif', extension: 'gif', size: gifSize },
  { contentType: 'image/webp', extension: 'webp', size: webpSize },
  { contentType: 'image/jpeg', extension: 'jpg', size: jpegSize },
] as const;

/**
 * Reads a JPEG, PNG, GIF or WebP image from its bytes, whatever `Content-Type` or file name it came with. SVG, HTML and
 * every other format are null, and so is a header that names no size.
 */
export const readImageHeader = (bytes: Buffer): ImageHeader | null => {
  for (const { contentType, extension, size } of formats) {
    const dimensions = size(bytes);
    if (!dimensions) continue;
    const [width, height] = dimensions;
    return width > 0 && height > 0 ? { contentType, extension, width, height } : null;
  }
  return null;
};
