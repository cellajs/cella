// review:unreviewed

import type { Node } from 'prosemirror-model';
import { EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { blockPlugins } from '~/modules/page/inline-editor/block-keys';
import { blocksToDoc, childrenOf, docToBlocks } from '~/modules/page/inline-editor/block-schema';
import { diffTokens } from '~/modules/page/inline-editor/diff-tokens';
import { bareLinkPattern, type DocBlock, type OpenedBlock } from '~/modules/page/inline-editor/doc-blocks';

/** A position on the page, relative to the top left corner of the block. */
export interface BlockPoint {
  x: number;
  y: number;
}

const editorClass = 'wrap-break-word whitespace-pre-wrap outline-none';

/** Words of `doc` that `base` does not have, underlined. */
function changedWords(doc: Node, base: Node): DecorationSet {
  const wordsOf = (node: Node) => {
    const words: { text: string; from: number }[] = [];
    node.descendants((child, pos) => {
      if (child.isText) for (const match of (child.text ?? '').matchAll(/\S+/g)) words.push({ text: match[0], from: pos + match.index });
    });
    return words;
  };
  const words = wordsOf(doc);
  const hunks = diffTokens(
    wordsOf(base).map((word) => word.text),
    words.map((word) => word.text),
  );
  // Where each hunk starts among the words of `doc`
  let shift = 0;
  const decorations = hunks.flatMap((hunk) => {
    const first = hunk.from + shift;
    shift += hunk.tokens.length - (hunk.to - hunk.from);
    return words
      .slice(first, first + hunk.tokens.length)
      .map(({ from, text }) => Decoration.inline(from, from + text.length, { class: 'underline decoration-2 underline-offset-4' }));
  });
  return DecorationSet.create(doc, decorations);
}

/** Bare web and email addresses, which the page shows as links. */
function bareLinks(doc: Node): Decoration[] {
  const links: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || node.marks.some((mark) => mark.type.name === 'link' || mark.type.name === 'code')) return;
    for (const { 0: address, index } of (node.text ?? '').matchAll(bareLinkPattern)) {
      links.push(Decoration.inline(pos + index, pos + index + address.length, { nodeName: 'a' }));
    }
  });
  return links;
}

/** Shows blocks as the page would, with the words that differ from `base` underlined. */
export function renderBlocks(mount: HTMLElement, blocks: DocBlock[], base: DocBlock[]): EditorView {
  const doc = blocksToDoc(blocks);
  return new EditorView(mount, {
    state: EditorState.create({ doc }),
    editable: () => false,
    attributes: { class: editorClass },
    decorations: () => changedWords(doc, blocksToDoc(base)),
  });
}

interface SessionHandlers {
  save: () => void;
  cancel: () => void;
  /** The selection or the text changed. */
  update: () => void;
}

/** One open block: an editor in the place of the rendered element, which stays in the page, hidden. */
export class BlockSession {
  readonly host: HTMLElement;
  /** Room above and below the text for the conflict panel. */
  readonly above = document.createElement('div');
  readonly below = document.createElement('div');
  readonly view: EditorView;
  readonly element: HTMLElement;
  target: OpenedBlock['target'];
  /** The text before the edit: what a change is measured from. */
  base: DocBlock[];
  private readonly restore: () => void;
  private isMarked = false;

  constructor(element: HTMLElement, opened: OpenedBlock, handlers: SessionHandlers) {
    this.element = element;
    this.target = opened.target;
    this.base = [opened.block];

    const style = getComputedStyle(element);
    const { marginTop, marginBottom, padding, textAlign } = style;
    // Some page styles reach only direct children of the page, and the copy button of a heading can raise its line.
    const { fontSize, fontWeight, color } = style;
    // As a ratio: inline code has a smaller font and its own line height
    const lineHeight = Number.parseFloat(style.lineHeight) / Number.parseFloat(fontSize);
    const { height } = element.getBoundingClientRect();
    const isHeading = opened.block.type === 'heading';
    const font = `font-size: ${fontSize}; font-weight: ${fontWeight}; line-height: ${lineHeight}; color: ${color};${isHeading ? ` min-height: ${height}px` : ''}`;
    const next = element.nextElementSibling instanceof HTMLElement ? element.nextElementSibling : null;
    const nextMargin = next && { before: next.style.marginTop, now: getComputedStyle(next).marginTop };
    const isCell = opened.block.type === 'cell';

    // A cell is replaced by a cell, anything else by a `div` whose blocks take the margins of the element.
    this.host = document.createElement(isCell ? element.tagName : 'div');
    if (isCell) Object.assign(this.host.style, { padding, textAlign });
    const mount = document.createElement('div');
    this.host.append(this.above, mount, this.below);

    const doc = blocksToDoc(this.base);
    this.view = new EditorView(mount, {
      state: EditorState.create({
        doc,
        plugins: [
          ...blockPlugins(doc.type.schema, handlers),
          this.pageStyles(isCell ? null : { type: opened.block.type, font, marginTop, marginBottom }),
        ],
      }),
      attributes: { class: editorClass, role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Docs text' },
      dispatchTransaction: (tr) => {
        this.view.updateState(this.view.state.apply(tr));
        handlers.update();
      },
      // Text from elsewhere comes in plain: its links and styles belong to another page
      handlePaste: (view, event) => {
        const html = event.clipboardData?.getData('text/html');
        if (html?.includes('data-pm-slice')) return false;
        const text = event.clipboardData?.getData('text/plain') ?? '';
        const isParagraph = view.state.selection.$from.parent.type.name === 'paragraph';
        view.pasteText(isParagraph ? text : text.replace(/\s*\n\s*/g, ' '));
        return true;
      },
    });

    element.after(this.host);
    element.style.display = 'none';
    // The heading above no longer is the direct neighbor of the next block, which styles read
    if (next && nextMargin) next.style.marginTop = nextMargin.now;
    this.restore = () => {
      element.style.display = '';
      if (next && nextMargin) next.style.marginTop = nextMargin.before;
    };
  }

  get isChanged() {
    return !this.view.state.doc.eq(blocksToDoc(this.base));
  }

  get blocks() {
    return docToBlocks(this.view.state.doc);
  }

  get text() {
    const { doc } = this.view.state;
    return doc.textBetween(0, doc.content.size, '\n\n');
  }

  /** Puts the caret at a point of the block, or selects from one point to another. */
  focusAt(from: BlockPoint, to: BlockPoint) {
    const rect = this.host.getBoundingClientRect();
    const [anchor, head] = [from, to].map(({ x, y }) => this.view.posAtCoords({ left: rect.left + x, top: rect.top + y })?.pos);
    const { tr, doc } = this.view.state;
    const end = doc.content.size;
    this.view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(anchor ?? end), doc.resolve(head ?? anchor ?? end))));
    this.view.focus();
  }

  /** Replaces the text, as a conflict does with the two edits merged; the caret goes to its end. */
  setBlocks(blocks: DocBlock[]) {
    const doc = blocksToDoc(blocks);
    const { state } = this.view;
    const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content);
    this.view.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)));
  }

  /** Locks the text, as while it is saved. */
  setEditable(isEditable: boolean) {
    this.view.setProps({ editable: () => isEditable });
    if (isEditable) this.view.focus();
  }

  /** Frames the block for the conflict panel and underlines what differs from the base. */
  setConflict(isConflict: boolean) {
    this.isMarked = isConflict;
    for (const name of ['my-4', 'rounded-md', 'border', 'p-3']) this.host.classList.toggle(name, isConflict);
    this.setEditable(!isConflict);
  }

  /** Gives the place back to the rendered element. */
  close() {
    this.restore();
    this.view.destroy();
    this.host.remove();
  }

  /** Gives the blocks together the margins of the rendered element, and the first of its type the font. */
  private pageStyles(page: { type: DocBlock['type']; font: string; marginTop: string; marginBottom: string } | null) {
    return new Plugin({
      props: {
        decorations: ({ doc }) => {
          if (this.isMarked) return changedWords(doc, blocksToDoc(this.base));
          const decorations = bareLinks(doc);
          const styled = childrenOf(doc).findIndex((node) => node.type.name === page?.type);
          doc.forEach((node, offset, index) => {
            if (!page) return;
            const styles = [
              index === 0 && `margin-top: ${page.marginTop}`,
              index === styled && page.font,
              index === doc.childCount - 1 && `margin-bottom: ${page.marginBottom}`,
            ].filter((style) => style !== false);
            if (styles.length) decorations.push(Decoration.node(offset, offset + node.nodeSize, { style: styles.join('; ') }));
          });
          return DecorationSet.create(doc, decorations);
        },
      },
    });
  }
}
