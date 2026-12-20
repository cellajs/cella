// review:unreviewed

import type { Props } from '@blocknote/core';
import type { mediaBlockConfigs } from 'shared/documents/blocknote-schema-configs';
import type { MediaBlockType } from 'shared/documents/text-from-block';
import { fileKindOf } from 'shared/file-kind';
import { textFormatOf } from '~/modules/common/blocknote/helpers/text-file';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

type ImageProps = Props<typeof mediaBlockConfigs.image.propSchema>;

/** `previewWidth` exists only on the blocks that preview their file, `look` only on a picture and a video. */
export type MediaBlockProps = Props<typeof mediaBlockConfigs.file.propSchema> & Partial<Pick<ImageProps, 'previewWidth' | 'look'>>;

export interface MediaBlockShape {
  id: string;
  type: MediaBlockType;
  props: MediaBlockProps;
}

export interface MediaRenderProps {
  block: MediaBlockShape;
  editor: AnyBlockNoteEditor;
}

export const showsPreview = (block: MediaBlockShape) => block.type !== 'file';

/** True for a URL from the static render's second pass; an attachment id or a storage key loads nothing. */
export const isLoadableUrl = (url: string) => /^(https?:|blob:)/.test(url);

/** A file block as BlockNote fills it: one stored before a prop existed lacks that prop. */
export const fileDefaults = {
  backgroundColor: 'default',
  name: '',
  url: '',
  caption: '',
  attachmentId: '',
  width: 0,
  height: 0,
  mimeType: '',
  size: 0,
  excerpt: '',
} satisfies MediaBlockProps;

/** Whether a click opens the block's file as text, in its row's box. */
export const isTextFileBlock = ({ type, props }: MediaBlockShape) => type === 'file' && !!textFormatOf(props.name, props.mimeType);

export const kindOf = (block: MediaBlockShape) =>
  fileKindOf(block.props.mimeType || (block.type === 'file' ? undefined : block.type), block.props.name);

// Another client may have removed the block meanwhile.
export const updateProps = (editor: AnyBlockNoteEditor, blockId: string, props: Partial<MediaBlockProps>) => {
  if (editor.getBlock(blockId)) editor.updateBlock(blockId, { props });
};
