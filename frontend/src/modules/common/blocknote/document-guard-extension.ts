import { createExtension, createStore, getBlock, nodeToBlock, removeAndInsertBlocks } from '@blocknote/core';
import i18n from 'i18next';
import { Fragment, type Mark, type Node as PMNode, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { bracketDepth, documentRequestBytes, maxBlockDepth, maxDocumentRequestBytes } from 'shared/documents/document-limits';
import { ySyncPluginKey, yUndoPluginKey } from 'y-prosemirror';
import { excerptLength } from '~/modules/common/blocknote/helpers/pasted-text';
import type { AnyBlockNoteEditor, InsertedBlocks } from '~/modules/common/blocknote/types';
import { toaster } from '~/modules/common/toaster/toaster';

/** Levels blocks nest to in the editor, a top-level block being level 1. */
const maxNestingLevels = 9;

// Within this of the limit an edit is measured with what plugins append to it (an autolink, a trailing block): they go in or stay out with it
const boundMarginBytes = 4096;
// What a tick, a heading level or a mark adds at most. It goes in up to the margin past the limit: a full description stays editable.
const toggleBytes = 16;
const nearlyFullBytes = maxDocumentRequestBytes * 0.8;
const fillDelayMs = 1000;
// The editor a drop came from takes the dragged blocks out after the drop, on a timer
const dropDeleteMs = 500;

// A file block's id, type, default props, attachment id, size and pixel size, and its address but for the name in it
const fileBlockBaseBytes = 1024;
// A control character is six characters in the JSON and seven bytes in the request: the most a character of an excerpt takes
const excerptCharBytes = 7;

/** The guard's plugin key; `measured` as its meta lets an edit through that the limit helpers measured with the edits after it. */
export const documentGuardKey = new PluginKey('document-guard');

/** A document against the server's rule: its request bytes (`documentRequestBytes`), its JSON's bracket depth (`bracketDepth`), its block levels. */
interface DocumentMeasure {
  bytes: number;
  brackets: number;
  levels: number;
}

/** The line an editor shows above its document: full past the limit or once a small edit was refused for its size. */
export type DocumentFill = 'nearly-full' | 'full';

type Refusal = 'size' | 'nesting';
type Step = Transaction['steps'][number];

// By node: ProseMirror shares an unchanged node between documents
const blockMeasures = new WeakMap<PMNode, DocumentMeasure>();
const docMeasures = new WeakMap<PMNode, DocumentMeasure>();
// At least a document's request bytes: its measure, or the bound of the edits since the last one
const upperBounds = new WeakMap<PMNode, number>();

const childGroup = (node: PMNode) => (node.lastChild?.type.isInGroup('childContainer') ? node.lastChild : undefined);

const measureBlock = (node: PMNode, doc: PMNode): DocumentMeasure => {
  const cached = blockMeasures.get(node);
  if (cached) return cached;
  const own = JSON.stringify({ ...nodeToBlock(node, doc), children: [] });
  const measure = { bytes: documentRequestBytes(own), brackets: bracketDepth(own), levels: 1 };
  childGroup(node)?.forEach((child, _offset, index) => {
    const inner = measureBlock(child, doc);
    // Inside the block's own `children` array: two brackets deeper, a comma apart
    measure.bytes += inner.bytes + (index > 0 ? 1 : 0);
    measure.brackets = Math.max(measure.brackets, 2 + inner.brackets);
    measure.levels = Math.max(measure.levels, 1 + inner.levels);
  });
  blockMeasures.set(node, measure);
  return measure;
};

/** A document's blocks measured as `JSON.stringify(docToBlocks(doc))`, converting only the blocks no earlier document shared. */
export const measureDocument = (doc: PMNode): DocumentMeasure => {
  const cached = docMeasures.get(doc);
  if (cached) return cached;
  const measure = { bytes: 2, brackets: 1, levels: 0 };
  doc.firstChild?.forEach((child, _offset, index) => {
    const inner = measureBlock(child, doc);
    measure.bytes += inner.bytes + (index > 0 ? 1 : 0);
    measure.brackets = Math.max(measure.brackets, 1 + inner.brackets);
    measure.levels = Math.max(measure.levels, inner.levels);
  });
  docMeasures.set(doc, measure);
  upperBounds.set(doc, measure.bytes);
  return measure;
};

/** The request bytes an editor's document may still grow by before the server refuses it. */
export const documentRoom = (editor: AnyBlockNoteEditor) => Math.max(0, maxDocumentRequestBytes - measureDocument(editor.prosemirrorState.doc).bytes);

/** Steps on one transaction of the editor's. */
export type DocumentChange = (tr: Transaction) => void;

/** Puts `blocks` in place of a block and its nested blocks after them, a level up: text typed under a file stays where the file was. */
export const replaceBlock =
  (id: string, blocks: InsertedBlocks): DocumentChange =>
  (tr) => {
    const block = getBlock(tr.doc, id);
    if (block) removeAndInsertBlocks(tr, [id], [...blocks, ...block.children]);
  };

/** The state with only the plugins that append to a change, which decide the document it leaves: a table filled to its grid, an autolink, the lift. */
export const documentState = (state: EditorState) => state.reconfigure({ plugins: state.plugins.filter(({ spec }) => spec.appendTransaction) });

/** The state `changes` leave, each a transaction of its own applied as the editor applies one, without dispatching. */
export const applyChanges = (state: EditorState, changes: DocumentChange[]) =>
  changes.reduce((next, change) => {
    const tr = next.tr;
    change(tr);
    return next.apply(tr);
  }, state);

/** The state `changes` leave where its document stays within the request bytes and bracket depth the server takes; undefined past them or where the editor cannot make them. */
export const withinDocumentLimit = (state: EditorState, changes: DocumentChange[]) => {
  try {
    const next = applyChanges(state, changes);
    const { bytes, brackets } = measureDocument(next.doc);
    return bytes > maxDocumentRequestBytes || brackets > maxBlockDepth ? undefined : next;
  } catch {
    return undefined;
  }
};

/** Makes `changes` in the editor, a transaction each, where they pass `withinDocumentLimit`; false where nothing changed. */
export const changeWithinLimit = (editor: AnyBlockNoteEditor, changes: DocumentChange[]) => {
  if (!withinDocumentLimit(documentState(editor.prosemirrorState), changes)) return false;
  // Measured as a whole: the guard would judge the first of them with what the later ones take out still in
  for (const change of changes) editor.transact((tr) => change(tr.setMeta(documentGuardKey, 'measured')));
  return true;
};

// By shape: prosemirror-transform is no dependency of the app, and a minified build renames its classes
const replaceOf = (step: Step) => {
  if (!('slice' in step) || !(step.slice instanceof Slice) || !('from' in step) || !('to' in step)) return undefined;
  if (typeof step.from !== 'number' || typeof step.to !== 'number') return undefined;
  return { slice: step.slice, from: step.from, to: step.to, around: 'gapFrom' in step };
};

const holds = (slice: Slice, test: (node: PMNode) => boolean) => {
  let found = false;
  slice.content.descendants((node) => {
    found ||= test(node);
    return !found;
  });
  return found;
};

// Inside the document's JSON a string is escaped once, and the request escapes that JSON again; its quote marks belong to the run
const textBytes = (text: string) => documentRequestBytes(JSON.stringify(text)) - 4;

// A run's object and the one it splits off, with each mark's attributes (a link's address) twice
const runBytes = (marks: readonly Mark[]) =>
  120 + marks.reduce((sum, mark) => sum + 2 * documentRequestBytes(JSON.stringify(mark.attrs)) + 2 * mark.type.name.length + 24, 0);

/** The most a file's block takes once its upload filled it in: its name twice (in the block and in its address), its type, an excerpt. */
export const fileBlockRoom = (file: { name: string; type: string }) =>
  fileBlockBaseBytes + 2 * textBytes(file.name) + textBytes(file.type) + excerptCharBytes * excerptLength;

// The most an edit adds that only puts text in or takes content out; undefined for any other edit
const textGrowth = (tr: Transaction) => {
  let total = 0;
  for (const [index, step] of tr.steps.entries()) {
    const replace = replaceOf(step);
    if (!replace || replace.around) return undefined;
    let textOnly = true;
    replace.slice.content.forEach((node) => {
      if (node.isText) total += textBytes(node.text ?? '') + runBytes(node.marks);
      else textOnly = false;
    });
    if (!textOnly) return undefined;
    if (replace.slice.content.childCount > 0) total += runBytes((tr.docs[index] ?? tr.doc).resolve(replace.from).marks());
  }
  return total;
};

const cellAt = (doc: PMNode, pos: number) => {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = $pos.node(depth).type.spec.tableRole;
    if (role === 'cell' || role === 'header_cell') return $pos.before(depth);
  }
  return undefined;
};

// prosemirror-tables fills a table's short rows in a transaction it appends to one that inserts table parts or spans cells
const touchesTable = (tr: Transaction) =>
  tr.steps.some((step, index) => {
    const replace = replaceOf(step);
    if (!replace) return false;
    if (holds(replace.slice, (node) => !!node.type.spec.tableRole)) return true;
    const before = tr.docs[index] ?? tr.doc;
    return replace.from !== replace.to && cellAt(before, replace.from) !== cellAt(before, replace.to);
  });

const isPaste = (tr: Transaction) => !!tr.getMeta('paste') || tr.getMeta('uiEvent') === 'paste' || tr.getMeta('uiEvent') === 'drop';

// prosemirror-history marks its undo and redo with its plugin key, which it does not export
const isHistoryStep = (tr: Transaction) => !!tr.getMeta('history$');

const grows = (after: number, before: number, limit: number) => after > limit && after > before;

const holdsContent = (tr: Transaction) =>
  tr.steps.some((step) => {
    const replace = replaceOf(step);
    return !!replace && holds(replace.slice, (node) => node.type.isInGroup('blockContent'));
  });

const blockIds = (slice: Slice) => {
  const ids: unknown[] = [];
  slice.content.descendants((node) => {
    if (node.type.isInGroup('bnBlock')) ids.push(node.attrs.id);
  });
  return ids;
};

// The blocks a transaction takes out whole, by id
const removedIds = (tr: Transaction) => {
  const removed = new Set<unknown>();
  for (const [index, step] of tr.steps.entries()) {
    const replace = replaceOf(step);
    if (!replace) continue;
    const { from, to } = replace;
    (tr.docs[index] ?? tr.doc).nodesBetween(from, to, (node, pos) => {
      if (node.type.isInGroup('bnBlock') && pos >= from && pos + node.nodeSize <= to) removed.add(node.attrs.id);
    });
  }
  return removed;
};

// A move puts back the blocks it took out, by id: a drag within the editor, a keyboard move. A copy or a drop from another editor takes nothing out.
const isMove = (tr: Transaction) => {
  const inserted = tr.steps.flatMap((step) => {
    const replace = replaceOf(step);
    return replace ? blockIds(replace.slice) : [];
  });
  const removed = removedIds(tr);
  return inserted.length > 0 && inserted.every((id) => removed.has(id));
};

// Local blocks going in with their content: a move keeps its nesting, Tab and Shift-Tab carry no content, and remote steps are never rewritten
const lifts = (tr: Transaction) => !tr.getMeta(ySyncPluginKey) && holdsContent(tr) && !isMove(tr);

const sameText = (before: PMNode, after: PMNode) =>
  before.textBetween(0, before.content.size, '\n', '\n') === after.textBetween(0, after.content.size, '\n', '\n');

// Content taken out and none put in, with no input event: what BlockNote does to the editor a drop came from
const takesOut = (tr: Transaction) =>
  !tr.getMeta('uiEvent') &&
  tr.steps.every((step) => {
    const replace = replaceOf(step);
    return !!replace && replace.from < replace.to && !holds(replace.slice, (node) => node.isText || node.type.isInGroup('blockContent'));
  });

// Every mounted editor's view: a refused drop finds the editor its blocks came from among them
const views = new Set<EditorView>();

// The blocks of a drop another editor refused, and the editor they came from, which then takes them out
let refusedDrop: { source: EditorView; ids: Set<unknown>; at: number } | undefined;

const holdsBlock = (doc: PMNode, id: unknown) => {
  let found = false;
  doc.descendants((node) => {
    found ||= node.type.isInGroup('bnBlock') && node.attrs.id === id;
    return !found;
  });
  return found;
};

// BlockNote's drag gives every editor the dragged blocks as its drag; a drop from another app gives none
const recordRefusedDrop = (target: EditorView) => {
  const ids = target.dragging ? blockIds(target.dragging.slice) : [];
  const source = ids.length ? [...views].find((other) => other !== target && holdsBlock(other.state.doc, ids[0])) : undefined;
  refusedDrop = source ? { source, ids: new Set(ids), at: performance.now() } : undefined;
};

// The editor a refused drop came from taking out its dragged blocks, in the moment after the drop
const takesOutRefusedDrop = (tr: Transaction, view: EditorView) => {
  if (refusedDrop?.source !== view || performance.now() - refusedDrop.at >= dropDeleteMs || !takesOut(tr)) return false;
  const removed = [...removedIds(tr)];
  const dragged = refusedDrop.ids;
  return removed.length > 0 && removed.every((id) => dragged.has(id));
};

const blocksAtCap = (doc: PMNode) => {
  const found: { node: PMNode; pos: number }[] = [];
  const walk = (group: PMNode, start: number, level: number) =>
    group.forEach((child, offset) => {
      const children = childGroup(child);
      if (!children || level + measureBlock(child, doc).levels - 1 <= maxNestingLevels) return;
      const pos = start + offset;
      if (level === maxNestingLevels) found.push({ node: child, pos });
      else walk(children, pos + child.nodeSize - children.nodeSize, level + 1);
    });
  if (doc.firstChild) walk(doc.firstChild, 1, 1);
  return found;
};

// The block without its nested blocks, then each of those the same way: their text stays, their indentation goes
const flattened = (node: PMNode): PMNode[] => {
  const children = childGroup(node);
  if (!children) return [node];
  const nested: PMNode[] = [];
  children.forEach((child) => {
    nested.push(...flattened(child));
  });
  return [node.copy(node.content.cut(0, node.content.size - children.nodeSize)), ...nested];
};

/** Refuses a local edit that makes the document larger past the server's rule (`documentLimitExceeded`) or `maxNestingLevels`, and says why. */
export const documentGuardExtension = createExtension(() => {
  const store = createStore<{ fill: DocumentFill | undefined }>({ fill: undefined });
  let view: EditorView | undefined;
  // The document's bytes when an edit was refused for its size: the line says full until the document is smaller
  let fullAt: number | undefined;

  const showFill = (bytes: number) => {
    if (fullAt !== undefined && bytes < fullAt) fullAt = undefined;
    const fill = bytes > maxDocumentRequestBytes || fullAt !== undefined ? 'full' : bytes >= nearlyFullBytes ? 'nearly-full' : undefined;
    if (store.state.fill !== fill) store.setState({ fill });
  };

  const appended = (tr: Transaction, state: EditorState) => {
    try {
      return measureDocument(documentState(state).apply(tr).doc);
    } catch {
      // The editor's own apply throws the same way
      return undefined;
    }
  };

  const judge = (tr: Transaction, state: EditorState): Refusal | undefined => {
    const growth = textGrowth(tr);
    const table = touchesTable(tr);
    const paste = isPaste(tr);
    const upper = upperBounds.get(state.doc);
    // A deletion always goes in: a document past the limit can be shortened
    if (growth === 0 && !table) {
      if (upper !== undefined) upperBounds.set(tr.doc, upper);
      return undefined;
    }
    // A paste is measured with what plugins append to it wherever it goes in: the links of pasted addresses
    if (growth !== undefined && upper !== undefined && !table && !paste && upper + growth <= maxDocumentRequestBytes - boundMarginBytes) {
      upperBounds.set(tr.doc, upper + growth);
      return undefined;
    }
    const before = measureDocument(state.doc);
    let after = measureDocument(tr.doc);
    const deeper = after.levels > maxNestingLevels && after.levels > before.levels;
    if (table || paste || after.bytes > maxDocumentRequestBytes - boundMarginBytes || (deeper && lifts(tr))) after = appended(tr, state) ?? after;
    if (grows(after.bytes, before.bytes, maxDocumentRequestBytes)) {
      const toggle = after.bytes - before.bytes <= toggleBytes && after.bytes <= maxDocumentRequestBytes + boundMarginBytes;
      if (!toggle || growth !== undefined || !sameText(state.doc, tr.doc)) return 'size';
    }
    if (grows(after.levels, before.levels, maxNestingLevels) || grows(after.brackets, before.brackets, maxBlockDepth)) return 'nesting';
    return undefined;
  };

  const report = (refusal: Refusal, tr: Transaction, state: EditorState) => {
    if (view && tr.getMeta('uiEvent') === 'drop') recordRefusedDrop(view);
    queueMicrotask(() => {
      if (refusal === 'nesting') toaster(i18n.t('c:nesting_limit.text', { count: maxNestingLevels }));
      else if (isPaste(tr)) toaster.warning(i18n.t('c:paste_too_large'), { description: i18n.t('c:paste_too_large.text') });
      else if (isHistoryStep(tr)) toaster.warning(i18n.t('c:undo_too_large'), { description: i18n.t('c:undo_too_large.text') });
      else if (maxDocumentRequestBytes - measureDocument(state.doc).bytes >= boundMarginBytes) toaster.warning(i18n.t('c:add_too_large.text'));
      else {
        fullAt = measureDocument(state.doc).bytes;
        showFill(fullAt);
        toaster.warning(i18n.t('c:description_full'), { description: i18n.t('c:description_full.text') });
      }
    });
  };

  // An undo is in the Y.Doc before the editor sees it and cannot be refused. The opposite step puts the document back before a window posts it.
  const reverseUndoPastLimit = (tr: Transaction, state: EditorState) => {
    const undoManager = yUndoPluginKey.getState(state)?.undoManager;
    const undoing = !!undoManager?.undoing;
    if (!undoManager || (!undoing && !undoManager.redoing)) return;
    const before = measureDocument(state.doc);
    const after = measureDocument(tr.doc);
    const size = grows(after.bytes, before.bytes, maxDocumentRequestBytes);
    if (!size && !grows(after.levels, before.levels, maxNestingLevels) && !grows(after.brackets, before.brackets, maxBlockDepth)) return;
    queueMicrotask(() => {
      if (undoing) undoManager.redo();
      else undoManager.undo();
      if (size) toaster.warning(i18n.t('c:undo_too_large'), { description: i18n.t('c:undo_too_large.text') });
      else toaster(i18n.t('c:nesting_limit.text', { count: maxNestingLevels }));
    });
  };

  const guard = new Plugin({
    key: documentGuardKey,
    filterTransaction: (tr, state) => {
      if (!tr.docChanged || tr.getMeta(documentGuardKey) === 'measured') return true;
      try {
        // The relay's, the HTTP pull's and an undo's steps are in the Y.Doc already: refusing them would part the editor from it
        const sync: { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined = tr.getMeta(ySyncPluginKey);
        if (sync?.isChangeOrigin) {
          if (sync.isUndoRedoOperation) reverseUndoPastLimit(tr, state);
          return true;
        }
        // What a plugin appends to an edit arrives unmarked from a state that is not the view's: refused, it stays out without a word and the edit keeps its text
        const live = !!view && view.state === state;
        if (live && view && takesOutRefusedDrop(tr, view)) {
          refusedDrop = undefined;
          return false;
        }
        const refusal = judge(tr, state);
        if (refusal && live) report(refusal, tr, state);
        return !refusal;
      } catch (error) {
        // A throw here would lose the edit: one the block converter cannot read goes in unmeasured
        console.error('Document guard failed:', error);
        return true;
      }
    },
    view: (editorView) => {
      view = editorView;
      views.add(editorView);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const measureLater = (doc: PMNode) => {
        const bound = upperBounds.get(doc);
        if (bound !== undefined && bound < nearlyFullBytes && !store.state.fill) return;
        clearTimeout(timer);
        timer = setTimeout(() => showFill(measureDocument(editorView.state.doc).bytes), fillDelayMs);
      };
      measureLater(editorView.state.doc);
      return {
        update: (next, previous) => {
          if (next.state.doc !== previous.doc) measureLater(next.state.doc);
        },
        destroy: () => {
          clearTimeout(timer);
          views.delete(editorView);
          if (view === editorView) view = undefined;
        },
      };
    },
  });

  const lift = new Plugin({
    key: new PluginKey('nesting-lift'),
    appendTransaction: (transactions, oldState, newState) => {
      const [root] = transactions;
      if (!root?.docChanged || root.getMeta('appendedTransaction') || !lifts(root)) return null;
      try {
        if (measureDocument(newState.doc).levels <= Math.max(maxNestingLevels, measureDocument(oldState.doc).levels)) return null;
        const kept = new Set(blocksAtCap(oldState.doc).map(({ node }) => node));
        const tr = newState.tr;
        for (const { node, pos } of blocksAtCap(newState.doc).reverse()) {
          if (!kept.has(node)) tr.replaceWith(pos, pos + node.nodeSize, Fragment.from(flattened(node)));
        }
        return tr.docChanged ? tr : null;
      } catch (error) {
        console.error('Nesting lift failed:', error);
        return null;
      }
    },
  });

  return { key: 'documentGuard' as const, store, prosemirrorPlugins: [guard, lift] };
});
