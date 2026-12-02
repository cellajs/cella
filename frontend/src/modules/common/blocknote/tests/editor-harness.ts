import { vi } from 'vitest';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

// jsdom has none, and ProseMirror's own paste of HTML makes one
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
// The paste's scroll measures the caret, and jsdom has no layout: an empty array, as its elements answer, stands in for a DOMRectList
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

export const media = {
  organizationId: '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  tenantId: 'tenant-1',
  upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() },
};

type MountedView = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: CustomBlockNoteEditor } } } };

/** The editor the app's `BlockNote` component mounted in `container`. */
export const editorIn = (container: ParentNode) => {
  const editor = container.querySelector<MountedView>('.ProseMirror')?.editor.schema.cached.blockNoteEditor;
  if (!editor) throw new Error('No editor is mounted in the container');
  return editor;
};

/** A paste as a browser dispatches it: `data` by MIME type, and `files` beside it. */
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

/** What `run` threw out of an event listener, kept from failing the test. */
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

type Inline = { text?: string; content?: Inline[] };
/** The text of inline content, the text of a link in it included; a string as it is. */
export const textOf = (content: unknown): string =>
  Array.isArray(content) ? content.map((part: Inline) => part.text ?? textOf(part.content)).join('') : typeof content === 'string' ? content : '';
