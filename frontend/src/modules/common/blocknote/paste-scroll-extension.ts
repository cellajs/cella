// review status:unreviewed

import { createExtension, type ExtensionOptions } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { AnyBlockNoteEditor } from '~/modules/common/blocknote/types';

type EditorView = NonNullable<AnyBlockNoteEditor['prosemirrorView']>;

const pluginKey = new PluginKey('paste-scroll');

// A band of the window, in client coordinates.
interface ScrollView {
  top: number;
  bottom: number;
}

interface PasteScrollOptions {
  /** Finds the element whose start a paste keeps in view; the editor when absent or when it finds none. */
  anchor?: (editorElement: HTMLElement) => Element | null;
  /** The band below pinned bars where `anchor` shows; a tall paste may scroll the anchor's start to the band's top. */
  view?: (anchor: Element) => ScrollView;
}

interface PendingPaste {
  /** The document before the paste: a paste that inserted nothing leaves the same object. */
  doc: EditorView['state']['doc'];
  anchor: Element;
  /** The anchor's top before the paste, in client coordinates. */
  anchorTop: number;
  /** The anchor's height before the paste. */
  anchorHeight: number;
  viewOf?: (anchor: Element) => ScrollView;
  startInView: boolean;
  /** The caret line's top before the paste; undefined when the caret was out of view. */
  caretTop?: number;
  observer: ResizeObserver;
}

const scrollerOf = (element: Element): Element | null => {
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (/auto|scroll|overlay/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
};

// Bars pinned over the scroller are not subtracted: a sticky dialog header's shadow covers more than its own box
const scrollerView = (anchor: Element): ScrollView => {
  const scroller = scrollerOf(anchor);
  if (!scroller) return { top: 0, bottom: window.innerHeight };
  const { top, bottom } = scroller.getBoundingClientRect();
  return { top: Math.max(top, 0), bottom: Math.min(bottom, window.innerHeight) };
};

// Applies the editor's scroll threshold and margin as ProseMirror does.
const revealDistance = (editorView: EditorView, caret: ScrollView, view: ScrollView) => {
  const side = (prop: 'scrollThreshold' | 'scrollMargin', edge: 'top' | 'bottom', fallback: number) => {
    const value = editorView.someProp(prop) || fallback;
    return typeof value === 'number' ? value : value[edge];
  };
  if (caret.bottom > view.bottom - side('scrollThreshold', 'bottom', 0)) return caret.bottom - view.bottom + side('scrollMargin', 'bottom', 5);
  if (caret.top < view.top + side('scrollThreshold', 'top', 0)) return caret.top - view.top - side('scrollMargin', 'top', 5);
  return 0;
};

/** Reveals the caret after a paste and keeps the anchor's start in view; a start above the view pins the caret line. */
export const pasteScrollExtension = createExtension(({ editor, options }: ExtensionOptions<PasteScrollOptions | undefined>) => {
  let pending: PendingPaste | undefined;

  const settle = () => {
    if (!pending) return;
    const { doc, anchor, anchorTop, anchorHeight, viewOf, startInView, caretTop, observer } = pending;
    observer.disconnect();
    pending = undefined;

    const editorView = editor.prosemirrorView;
    if (!editorView || editorView.state.doc === doc || !anchor.isConnected) return;

    const view = viewOf?.(anchor) ?? scrollerView(anchor);
    const caret = editorView.coordsAtPos(editorView.state.selection.head);
    const reveal = revealDistance(editorView, caret, view);
    if (!reveal) return;

    const { top, height } = anchor.getBoundingClientRect();
    // The default view counts a pinned bar as shown: a tall paste in it keeps the start where it stood
    const keepsStart = startInView && caretTop !== undefined && height - anchorHeight >= view.bottom - view.top;
    const keepsCaretLine = !startInView && caretTop !== undefined;
    // Truncated: a start a subpixel past the limit counts as at the limit
    const room = Math.trunc(top - (viewOf ? view.top : anchorTop));
    const distance = keepsCaretLine ? caret.top - caretTop : keepsStart ? Math.min(reveal, room) : reveal;
    if (Math.round(distance)) (scrollerOf(anchor) ?? window).scrollBy({ top: distance, behavior: 'instant' });
  };

  const start = () => {
    const editorView = editor.prosemirrorView;
    if (pending || !editorView || !editor.isEditable) return;

    const named = options?.anchor?.(editorView.dom);
    const anchor = named ?? editorView.dom;
    const viewOf = named ? options?.view : undefined;
    const view = viewOf?.(anchor) ?? scrollerView(anchor);
    const { top: anchorTop, height: anchorHeight } = anchor.getBoundingClientRect();
    if (anchorTop >= view.bottom) return;

    const caret = editorView.coordsAtPos(editorView.state.selection.head);
    // The observer first reports once the paste is laid out
    const observer = new ResizeObserver(settle);
    observer.observe(anchor);

    const paste: PendingPaste = {
      doc: editorView.state.doc,
      anchor,
      anchorTop,
      anchorHeight,
      viewOf,
      observer,
      startInView: anchorTop >= view.top - 1,
      caretTop: caret.bottom > view.top && caret.top < view.bottom ? caret.top : undefined,
    };
    pending = paste;
    // An anchor without a box is never reported. A later paste waits for its own report.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (pending === paste) settle();
      }),
    );
  };

  return {
    key: 'pasteScroll' as const,
    mount: ({ dom, signal }) => {
      // Capture: it runs before the handlers that insert the paste, the editor's own and any extension's
      dom.addEventListener('paste', start, { capture: true, signal });
      return () => {
        pending?.observer.disconnect();
        pending = undefined;
      };
    },
    // Held back during a paste: ProseMirror's scroll would hide the anchor's start and shift a virtualized list's rows
    prosemirrorPlugins: [new Plugin({ key: pluginKey, props: { handleScrollToSelection: () => !!pending } })],
  };
});
