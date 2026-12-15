// review:unreviewed

import { textFileTypeOf } from 'shared/file-kind';
import { excerptLength, excerptOf, textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import type { CustomBlockMediaTypes } from '~/modules/common/blocknote/types';
import type { FileBlockProps } from '~/modules/common/blocknote/uploads/file-blocks';

/** A text format's name makes a `file` block even when the content type says otherwise (`.ts` reads as MPEG video). */
export const mediaTypeOf = (name: string | undefined, mimeType: string | undefined): CustomBlockMediaTypes => {
  if (textFileTypeOf(name)) return 'file';
  if (mimeType?.startsWith('image/')) return 'image';
  if (mimeType?.startsWith('video/')) return 'video';
  if (mimeType?.startsWith('audio/')) return 'audio';
  return 'file';
};

const measureImageBlobSize = (blob: Blob): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      const size = image.naturalWidth > 0 && image.naturalHeight > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : null;
      URL.revokeObjectURL(url);
      resolve(size);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    image.src = url;
  });

// A video the browser cannot play may never fire `loadedmetadata`; with no size it takes one tile.
const videoMetadataTimeoutMs = 5_000;

/** Frame size with rotation applied: a phone video reads as portrait. */
const measureVideoBlobSize = (blob: Blob): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    const finish = (size: { width: number; height: number } | null) => {
      clearTimeout(timer);
      // Without `load()` the element keeps the media it fetched, the file's bytes included.
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const timer = setTimeout(() => finish(null), videoMetadataTimeoutMs);
    video.onloadedmetadata = () =>
      finish(video.videoWidth > 0 && video.videoHeight > 0 ? { width: video.videoWidth, height: video.videoHeight } : null);
    video.onerror = () => finish(null);
    video.preload = 'metadata';
    video.muted = true;
    video.src = url;
  });

/** Reads a media file's pixel size or a text file's first lines; a binary file under a text name gets no excerpt. */
export const readFileFacts = async (blob: Blob, mimeType: string | undefined, name?: string): Promise<Partial<FileBlockProps>> => {
  const type = mediaTypeOf(name, mimeType);
  if (type === 'image') return (await measureImageBlobSize(blob)) ?? {};
  if (type === 'video') return (await measureVideoBlobSize(blob)) ?? {};
  const format = textFormatOf(name ?? '', mimeType);
  if (!format) return {};
  // A character takes at most four bytes in UTF-8
  const excerpt = excerptOf(await blob.slice(0, excerptLength * 4).text(), format);
  return excerpt.includes('\u0000') || excerpt.includes('\uFFFD') ? {} : { excerpt };
};
