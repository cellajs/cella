// review:unreviewed

import { appConfig } from 'shared';
import { vi } from 'vitest';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

// The editor drops the upload `media` hands it while the config has uploads off, as a new app's config does
appConfig.has.uploads = true;

// jsdom lacks `ClipboardEvent`, and ProseMirror's own paste of HTML creates one
vi.stubGlobal('ClipboardEvent', globalThis.ClipboardEvent ?? class extends Event {});
vi.stubGlobal(
  'ResizeObserver',
  globalThis.ResizeObserver ??
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
);
// The paste's scroll measures the caret: an empty array, also what jsdom's elements return, stands in for a DOMRectList
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

export const media = {
  organizationId: '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  tenantId: 'tenant-1',
  upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() },
};

interface MountedView extends HTMLElement {
  editor: { schema: { cached: { blockNoteEditor: CustomBlockNoteEditor } } };
}

export const editorIn = (container: ParentNode) => {
  const editor = container.querySelector<MountedView>('.ProseMirror')?.editor.schema.cached.blockNoteEditor;
  if (!editor) throw new Error('No editor is mounted in the container');
  return editor;
};

/** Dispatches a paste the way a browser does, with `data` keyed by MIME type. */
export const pasteEvent = (editor: Pick<CustomBlockNoteEditor, 'prosemirrorView'>, data: Record<string, string>, files: File[] = []) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      types: [...Object.keys(data), ...(files.length > 0 ? ['Files'] : [])],
      getData: (type: string) => data[type] ?? '',
      files,
      items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
    },
  });
  editor.prosemirrorView?.dom.dispatchEvent(event);
};

/** Errors that `run` throws out of event listeners, caught to keep them from failing the test. */
export const uncaughtIn = (run: () => void) => {
  const uncaught: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    event.preventDefault();
    uncaught.push(event.error);
  };
  window.addEventListener('error', onError);
  run();
  window.removeEventListener('error', onError);
  return uncaught;
};

interface Inline {
  text?: string;
  content?: Inline[];
}
/** The text of inline content, link text included; a string is returned as is. */
export const textOf = (content: unknown): string =>
  Array.isArray(content) ? content.map((part: Inline) => part.text ?? textOf(part.content)).join('') : typeof content === 'string' ? content : '';
