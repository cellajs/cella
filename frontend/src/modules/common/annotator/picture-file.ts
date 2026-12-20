// review:unreviewed

import { splitFileName } from 'shared/file-kind';

/** The types an edit takes: what a canvas reads and writes, without the GIF an edit would stop moving. */
export const editablePictureType = /^image\/(jpe?g|png|bmp|webp)$/;

/** A file name whose extension is the type of the bytes: an edit of a BMP is written as a JPEG. */
export const pictureFileName = (filename: string, type: string) => {
  const { base, extension } = splitFileName(filename);
  const subtype = type.slice(type.indexOf('/') + 1);
  const named = extension === subtype || (extension === 'jpg' && subtype === 'jpeg');
  return named ? filename : `${base}.${subtype}`;
};
