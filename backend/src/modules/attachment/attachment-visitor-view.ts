import { type FileKindName, fileKindOf } from 'shared/file-kind';
import { isSignableFile } from 'shared/storage-key';
import { formatBytes } from 'shared/utils/format-bytes';
import type { AttachmentModel } from '#/modules/attachment/attachment-db';
import { attachmentVariantSchema, attachmentVisitorViewSchema } from '#/modules/attachment/attachment-schema';
import type { VisitorView } from '#/modules/entities/visitor-view';
import { pick } from '#/utils/pick';

/** The word a link preview names a file's kind with. */
export const kindWords: Record<FileKindName, string> = {
  spreadsheet: 'Spreadsheet',
  presentation: 'Presentation',
  archive: 'Archive',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  json: 'JSON file',
  pdf: 'PDF',
  document: 'Document',
  text: 'Text file',
  file: 'File',
};

/** A shared file: its name, type and size, the variants a visitor may sign, and an unfurl over a picture of its kind. */
export const attachmentVisitorView: VisitorView<AttachmentModel, typeof attachmentVisitorViewSchema> = {
  schema: attachmentVisitorViewSchema,
  view: (_ctx, attachment) => ({
    ...pick(attachment, ['id', 'name', 'filename', 'contentType', 'convertedContentType', 'size']),
    variants: attachmentVariantSchema.options.filter(
      (variant) => (variant === 'original' || attachment.keys[variant] !== undefined) && isSignableFile(attachment, variant),
    ),
  }),
  unfurl: ({ name, filename, contentType, convertedContentType, size }) => {
    const kind = fileKindOf(convertedContentType || contentType);
    const extension = filename.lastIndexOf('.') > 0 ? filename.slice(filename.lastIndexOf('.') + 1).toUpperCase() : kindWords[kind];
    return {
      title: name || filename,
      description: [extension, size > 0 && formatBytes(size)].filter(Boolean).join(' · '),
      image: `/static/link-previews/${kind}.jpg`,
    };
  },
};
