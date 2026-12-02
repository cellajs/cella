import { createExtension, type ExtensionOptions } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import { type AttachmentMedia, insertFiles } from '~/modules/common/blocknote/custom-file-panel/file-insertion';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

const pluginKey = new PluginKey('file-entry');

interface FileEntryOptions {
  /** The editor's media while files become attachment rows, read per event: a host's `persist` changes between renders. */
  getMedia: () => AttachmentMedia | undefined;
}

/** The formats BlockNote pastes as content. With one on the clipboard, a file beside it is a picture of that content (a copied spreadsheet cell). */
const contentFormats = ['blocknote/html', 'text/markdown', 'text/html', 'text/plain', 'vscode-editor-data'];

// "Copy image" puts the picture beside its tag: HTML of that one image and no text, its plain text at most the address
const isCopiedImage = (data: DataTransfer) => {
  if (!data.types.includes('Files')) return false;
  const [file, ...more] = data.files;
  if (!file?.type.startsWith('image/') || more.length > 0 || typeof DOMParser === 'undefined') return false;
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

/** The block a drop lands on and the side of it: above the block's middle goes before it. A drop on no block goes after the last. */
const dropTarget = (editor: AnyBlockNoteEditor, event: DragEvent) => {
  const element = event.target instanceof Element ? event.target.closest('[data-id]') : null;
  const blockId = element?.getAttribute('data-id');
  if (!element || !blockId) {
    const last = editor.document[editor.document.length - 1];
    return last ? ({ blockId: last.id, placement: 'after' } as const) : undefined;
  }
  const { top, bottom } = element.getBoundingClientRect();
  return { blockId, placement: event.clientY < (top + bottom) / 2 ? 'before' : 'after' } as const;
};

/** How files enter a document that keeps attachment rows: a paste or a drop of them takes one upload (`insertFiles`), ahead of BlockNote's file-by-file handlers. */
export const fileEntryExtension = createExtension(({ editor, options }: ExtensionOptions<FileEntryOptions>) => ({
  key: 'fileEntry' as const,
  prosemirrorPlugins: [
    new Plugin({
      key: pluginKey,
      props: {
        handleDOMEvents: {
          paste: (_view, event) => {
            const media = options.getMedia();
            const files = filesOf(event.clipboardData);
            if (!media || !editor.isEditable || files.length === 0) return false;

            event.preventDefault();
            void insertFiles(editor, files, media);
            return true;
          },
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
