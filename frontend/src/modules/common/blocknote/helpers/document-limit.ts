// review:unreviewed

import { getBlock, nodeToBlock, removeAndInsertBlocks } from '@blocknote/core';
import type { Node as PMNode } from 'prosemirror-model';
import { type EditorState, PluginKey, type Transaction } from 'prosemirror-state';
import { bracketDepth, documentRequestBytes, maxBlockDepth, maxDocumentRequestBytes } from 'shared/documents/document-limits';
import { excerptLength } from '~/modules/common/blocknote/helpers/text-file';
import type { CustomBlock, CustomBlockNoteEditor, InsertedBlocks } from '~/modules/common/blocknote/types';

// A file block's id, type, default props, attachment id, size, pixel size and address, minus the name in the address
const fileBlockBaseBytes = 1024;
// Most an excerpt character takes: a control character is six characters in the JSON and seven bytes in the request.
const excerptCharBytes = 7;

// Measure: a document's request as the server measures it, cached per node

/** A document measured by the server's rule: `documentRequestBytes`, `bracketDepth` and its block levels. */
interface DocumentMeasure {
  bytes: number;
  brackets: number;
  levels: number;
}

// By node: ProseMirror shares an unchanged node between documents
const blockMeasures = new WeakMap<PMNode, DocumentMeasure>();
const docMeasures = new WeakMap<PMNode, DocumentMeasure>();
// At least a document's request bytes: its last measure plus the most the edits after that measure added
export const upperBounds = new WeakMap<PMNode, number>();

export const childGroup = (node: PMNode) => (node.lastChild?.type.isInGroup('childContainer') ? node.lastChild : undefined);

/** Measures `JSON.stringify(docToBlocks(doc))`; a block shared with an earlier document keeps its measure. */
export function measureDocument(doc: PMNode): DocumentMeasure {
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
}

export function measureBlock(node: PMNode, doc: PMNode): DocumentMeasure {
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
}

/** The request bytes an editor's document may still grow by before the server rejects it. */
export const documentRoom = (editor: CustomBlockNoteEditor) =>
  Math.max(0, maxDocumentRequestBytes - measureDocument(editor.prosemirrorState.doc).bytes);

// A string is escaped in the document's JSON and again in the request; its quote marks count in `runBytes`.
export const textBytes = (text: string) => documentRequestBytes(JSON.stringify(text)) - 4;

/** Most bytes a file's block takes once its upload filled it in; its name is in the block and in its address. */
export const fileBlockRoom = (file: { name: string; type: string }) =>
  fileBlockBaseBytes + 2 * textBytes(file.name) + textBytes(file.type) + excerptCharBytes * excerptLength;

// Outside writes: a change code makes passes the limit as a whole, then the guard as measured

/** Meta `measured` lets an edit through that the limit helpers measured with the edits after it. */
export const documentGuardKey = new PluginKey('document-guard');

export type DocumentChange = (tr: Transaction) => void;

/** Replaces block `id` with `blocks`, then its nested blocks a level up: text typed under a file stays in place. */
export const replaceBlock =
  (id: string, blocks: InsertedBlocks): DocumentChange =>
  (tr) => {
    const block: CustomBlock | undefined = getBlock(tr.doc, id);
    if (block) removeAndInsertBlocks(tr, [id], [...blocks, ...block.children]);
  };

/** The state with only the plugins that append transactions: they decide the document an edit leaves. */
export const documentState = (state: EditorState) => state.reconfigure({ plugins: state.plugins.filter(({ spec }) => spec.appendTransaction) });

/** The state `changes` leave, each applied in a transaction of its own like the editor does, without dispatching. */
export const applyChanges = (state: EditorState, changes: DocumentChange[]) =>
  changes.reduce((next, change) => {
    const tr = next.tr;
    change(tr);
    return next.apply(tr);
  }, state);

/** The state `changes` leave, or undefined when its document exceeds the server's limits or a change throws. */
export function withinDocumentLimit(state: EditorState, changes: DocumentChange[]) {
  try {
    const next = applyChanges(state, changes);
    const { bytes, brackets } = measureDocument(next.doc);
    return bytes > maxDocumentRequestBytes || brackets > maxBlockDepth ? undefined : next;
  } catch {
    return undefined;
  }
}

/** Makes `changes`, a transaction each, if they pass `withinDocumentLimit`; false when nothing changed. */
export function changeWithinLimit(editor: CustomBlockNoteEditor, changes: DocumentChange[]) {
  if (!withinDocumentLimit(documentState(editor.prosemirrorState), changes)) return false;
  // Measured as a whole: the guard would judge the first of them with what the later ones take out still in
  for (const change of changes) editor.transact((tr) => change(tr.setMeta(documentGuardKey, 'measured')));
  return true;
}
