// review:unreviewed

import { createExtension, type ExtensionOptions } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';
import type { AttachmentMedia } from '~/modules/common/blocknote/uploads/file-blocks';
import { insertFiles } from '~/modules/common/blocknote/uploads/insert-files';

const pluginKey = new PluginKey('file-entry');

interface FileEntryOptions {
  /** The editor's media while files become attachment rows; undefined in any other mode. */
  getMedia: () => AttachmentMedia | undefined;
}

/** Formats BlockNote pastes as content; a file on the clipboard beside them is an image of that content. */
const contentFormats = ['blocknote/html', 'text/markdown', 'text/html', 'text/plain', 'vscode-editor-data'];

// "Copy image" puts the file beside HTML of that one image, with plain text empty or the image's address.
const isCopiedImage = (data: DataTransfer) => {
  if (!data.types.includes('Files')) return false;
  const [file, ...more] = data.files;
  if (!file?.type.startsWith('image/') || more.length > 0) return false;
  if (['blocknote/html', 'text/markdown', 'vscode-editor-data'].some((format) => data.types.includes(format))) return false;
  const { body } = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');
  const [image, ...others] = body.querySelectorAll('img');
  const plain = data.getData('text/plain').trim();
  return !!image && others.length === 0 && !body.textContent?.trim() && (!plain || plain === image.getAttribute('src'));
};

const filesOf = (data: DataTransfer | null): File[] => {
  if (!data) return [];
  return !contentFormats.some((format) => data.types.includes(format)) || isCopiedImage(data) ? [...data.files] : [];
};

/** A drop above a block's middle goes before it; a drop on no block goes after the last block. */
const dropTarget = (editor: CustomBlockNoteEditor, event: DragEvent) => {
  const element = event.target instanceof Element ? event.target.closest('[data-id]') : null;
  const blockId = element?.getAttribute('data-id');
  if (!element || !blockId) {
    const last = editor.document[editor.document.length - 1];
    return last ? ({ blockId: last.id, placement: 'after' } as const) : undefined;
  }
  const { top, bottom } = element.getBoundingClientRect();
  return { blockId, placement: event.clientY < (top + bottom) / 2 ? 'before' : 'after' } as const;
};

/** Sends pasted files as one upload (`insertFiles`); false when the paste holds none or `media` is undefined. */
export const pasteFiles = (editor: CustomBlockNoteEditor, data: DataTransfer, media: AttachmentMedia | undefined) => {
  const files = filesOf(data);
  if (!media || files.length === 0) return false;
  void insertFiles(editor, files, media);
  return true;
};

/** Sends dropped files as one upload (`insertFiles`), ahead of BlockNote's file-by-file drop. */
export const fileEntryExtension = createExtension(({ editor, options }: ExtensionOptions<FileEntryOptions>) => ({
  key: 'fileEntry' as const,
  prosemirrorPlugins: [
    new Plugin({
      key: pluginKey,
      props: {
        handleDOMEvents: {
          drop: (_view, event) => {
            const media = options.getMedia();
            const files = filesOf(event.dataTransfer);
            if (!media || !editor.isEditable || files.length === 0) return false;

            event.preventDefault();
            void insertFiles(editor, files, media, { at: dropTarget(editor, event) });
            return true;
          },
        },
      },
    }),
  ],
}));
