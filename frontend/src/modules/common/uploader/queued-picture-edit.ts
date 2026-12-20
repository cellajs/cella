// review:unreviewed

import type { EditedPicture, PictureEdit } from '~/modules/attachment/annotate-mode';
import type { AnnotationLayer } from '~/modules/common/annotator/annotation-layer';
import { editablePictureType, pictureFileName } from '~/modules/common/annotator/picture-file';
import type { CustomUppy } from '~/modules/common/uploader/types';

// What an edited picture was made from, for as long as the queue holds the edited file: the next edit opens its shapes again
const sourcesByEdited = new WeakMap<Blob, { original: Blob; layer: AnnotationLayer }>();

/**
 * Puts an edited picture in a queued file's place, and redraws the file's thumbnail.
 * @throws When the queue no longer holds the file.
 */
export const keepEditedPicture = (uppy: CustomUppy, fileId: string, { blob, layer }: EditedPicture) => {
  const file = uppy.getFile(fileId);
  if (!(file?.data instanceof Blob)) throw new Error(`The queue holds no file ${fileId} to edit`);
  sourcesByEdited.set(blob, { original: sourcesByEdited.get(file.data)?.original ?? file.data, layer });
  // The browser may write another type than the picture had: the name and the type follow the bytes
  const type = blob.type || file.type;
  const name = pictureFileName(file.name, type);
  uppy.setFileState(fileId, { data: blob, size: blob.size, type, name, meta: { ...file.meta, name, type }, preview: undefined });
  uppy.emit('thumbnail:request', uppy.getFile(fileId));
};

/** The edit of a queued picture, or null for a file that takes none; `onKept` runs once the queue holds the edited picture. */
export const queuedPictureEdit = (uppy: CustomUppy, fileId: string, onKept: () => void): PictureEdit | null => {
  const file = uppy.getFile(fileId);
  if (!(file?.data instanceof Blob) || !editablePictureType.test(file.type)) return null;
  return {
    load: async () => {
      const { data } = uppy.getFile(fileId);
      if (!(data instanceof Blob)) throw new Error(`The queue holds no file ${fileId} to edit`);
      const source = sourcesByEdited.get(data);
      return source ? { picture: source.original, layer: source.layer } : { picture: data };
    },
    keep: async (edited) => {
      keepEditedPicture(uppy, fileId, edited);
      onKept();
    },
  };
};
