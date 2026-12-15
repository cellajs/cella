// review:unreviewed

import type { Props } from '@blocknote/core';
import type { mediaBlockConfigs } from 'shared/documents/blocknote-schema-configs';
import type { MediaBlockType } from 'shared/documents/text-from-block';
import { fileKindOf } from 'shared/file-kind';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

type ImageProps = Props<typeof mediaBlockConfigs.image.propSchema>;

/** `showPreview` and `previewWidth` exist only on the blocks that preview their file. */
export type MediaBlockProps = Props<typeof mediaBlockConfigs.file.propSchema> & Partial<Pick<ImageProps, 'showPreview' | 'previewWidth'>>;

export interface MediaBlockShape {
  id: string;
  type: MediaBlockType;
  props: MediaBlockProps;
}

export interface MediaRenderProps {
  block: MediaBlockShape;
  editor: AnyBlockNoteEditor;
}

export const showsPreview = (block: MediaBlockShape) => block.type !== 'file' && block.props.showPreview !== false;

/** True for a URL from the static render's second pass; an attachment id or a storage key loads nothing. */
export const isLoadableUrl = (url: string) => /^(https?:|blob:)/.test(url);

export const kindOf = (block: MediaBlockShape) =>
  fileKindOf(block.props.mimeType || (block.type === 'file' ? undefined : block.type), block.props.name);

// Another client may have removed the block meanwhile.
export const updateProps = (editor: AnyBlockNoteEditor, blockId: string, props: Partial<MediaBlockProps>) => {
  if (editor.getBlock(blockId)) editor.updateBlock(blockId, { props });
};
