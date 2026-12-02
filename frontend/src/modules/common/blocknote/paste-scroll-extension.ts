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
  /** The element whose start a paste keeps in view, found from the editor's element. Default, and where it finds none: the editor. */
  anchor?: (editorElement: HTMLElement) => Element | null;
  /** Where an element `anchor` found shows, below any pinned bar: a tall paste then follows the caret until the anchor's start reaches the view's top, else the start keeps its place. */
  view?: (anchor: Element) => ScrollView;
}

interface PendingPaste {
  /** The document before the paste: a paste that inserted nothing leaves the same object. */
  doc: EditorView['state']['doc'];
  anchor: Element;
  /** The anchor's top before the paste, in client coordinates. */
  anchorTop: number;
  /** The anchor's height before the paste, to tell how much the paste added. */
  anchorHeight: number;
  viewOf?: (anchor: Element) => ScrollView;
  /** The anchor's start showed before the paste. */
  startInView: boolean;
  /** The caret line's top before the paste, while it showed. */
  caretTop?: number;
  observer: ResizeObserver;
}

const scrollerOf = (element: Element): Element | null => {
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (/auto|scroll|overlay/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
};

// Bars pinned over the box are not in it: a sticky dialog header covers more than its own box with its shadow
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

/**
 * Where a paste leaves the view. A caret that still shows moves nothing. With the anchor's start and the caret in view,
 * a paste shorter than the view reveals the caret and a taller one keeps that start in view; with the start above the
 * view, the caret line keeps its place on screen. A caret out of view is revealed; a paste below the view keeps
 * ProseMirror's scroll.
 */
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
    // The default view knows no sticky bar: a start it counts as shown may be covered, and then nothing would show
    const keepsStart = startInView && caretTop !== undefined && height - anchorHeight >= view.bottom - view.top;
    const keepsCaretLine = !startInView && caretTop !== undefined;
    // Truncated: a subpixel start past its limit counts as at it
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
    // Its first report comes once the paste is laid out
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
    // Held back during a paste: ProseMirror's scroll would put the anchor's start above the view, and a virtualized list would shift its rows by the growth on top.
    prosemirrorPlugins: [new Plugin({ key: pluginKey, props: { handleScrollToSelection: () => !!pending } })],
  };
});
