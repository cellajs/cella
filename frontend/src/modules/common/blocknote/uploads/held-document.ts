// review:unreviewed

import { mediaBlockTypes } from 'shared/documents/text-from-block';
import { generateId } from 'shared/utils/entity-id';
import { type Transaction, XmlElement, type XmlFragment } from 'yjs';
import type { FileBlockProps } from '~/modules/common/blocknote/uploads/file-blocks';
import { mediaTypeOf } from '~/modules/common/blocknote/uploads/file-facts';

// Differs from the editor binding's origin, which undo tracks: an undo never takes back a file an upload wrote in.
const uploadEndOrigin = Symbol('upload-end');

const isElement = (node: unknown): node is XmlElement => node instanceof XmlElement;

const blockContainerOf = (node: XmlFragment | XmlElement, blockId: string): XmlElement | undefined => {
  for (const child of node.toArray().filter(isElement)) {
    if (child.nodeName === 'blockContainer' && child.getAttribute('id') === blockId) return child;
    const found = blockContainerOf(child, blockId);
    if (found) return found;
  }
  return undefined;
};

// y-prosemirror keeps a node's attributes unchanged: props set here read back like props `updateBlock` writes.
export const writeBlockProps = (fragment: XmlFragment, blockId: string, props: Partial<FileBlockProps>) => {
  const content: XmlElement<Record<string, string | number>> | undefined = blockContainerOf(fragment, blockId)
    ?.toArray()
    .find((child): child is XmlElement => isElement(child) && child.nodeName !== 'blockGroup');
  if (!content || !mediaBlockTypes.has(content.nodeName)) return false;
  fragment.doc?.transact(() => {
    for (const [key, value] of Object.entries(props)) if (value !== undefined) content.setAttribute(key, value);
  }, uploadEndOrigin);
  return true;
};

const emptyParagraph = () => {
  const container = new XmlElement('blockContainer');
  container.setAttribute('id', generateId());
  container.insert(0, [new XmlElement('paragraph')]);
  return container;
};

// Lifts the block's nested blocks a level up, matching `replaceBlock` in an open editor.
export const takeOutOfDocument = (fragment: XmlFragment, blockId: string) => {
  const container = blockContainerOf(fragment, blockId);
  const group = container?.parent;
  if (!container || !(group instanceof XmlElement)) return false;
  const nested = container.toArray().find((child): child is XmlElement => isElement(child) && child.nodeName === 'blockGroup');
  const lifted = (nested?.toArray() ?? []).filter(isElement).map((child) => child.clone());
  const holder = group.parent;
  fragment.doc?.transact(() => {
    // The editor drops an empty group: a nested group goes with its last block; the top group gets an empty line.
    if (lifted.length === 0 && group.length === 1 && holder instanceof XmlElement) holder.delete(holder.toArray().indexOf(group), 1);
    else {
      if (lifted.length === 0 && group.length === 1) lifted.push(emptyParagraph());
      const index = group.toArray().indexOf(container);
      group.delete(index, 1);
      group.insert(index, lifted);
    }
  }, uploadEndOrigin);
  return true;
};

// A file put back goes after the last block: nothing a colleague wrote meanwhile moves.
export const appendFileBlocks = (fragment: XmlFragment, files: FileBlockProps[]) => {
  const group = fragment.get(0);
  if (!(group instanceof XmlElement)) return false;
  const blocks = files.map((props) => {
    const content = new XmlElement(mediaTypeOf(props.name, props.mimeType));
    const attributes: XmlElement<Record<string, string | number>> = content;
    for (const [key, value] of Object.entries(props)) if (value !== undefined) attributes.setAttribute(key, value);
    const container = new XmlElement('blockContainer');
    container.setAttribute('id', generateId());
    container.insert(0, [content]);
    return container;
  });
  fragment.doc?.transact(() => group.insert(group.length, blocks), uploadEndOrigin);
  return true;
};

// A colleague who saw no claim may remove an uploading block; only such a remote removal is reported at the end.
export const watchRemovals = (fragment: XmlFragment | null, blockIds: string[]) => {
  const removed = new Set<string>();
  const doc = fragment?.doc;
  if (!fragment || !doc) return { removed, stop: () => {} };
  const containers = new Map(blockIds.map((id) => [id, blockContainerOf(fragment, id)]));
  const check = (transaction: Transaction) => {
    for (const [id, container] of containers) {
      if (container && !container._item?.deleted) continue;
      // A move deletes a block's container and makes another with its id
      const found = blockContainerOf(fragment, id);
      if (found) containers.set(id, found);
      else if (container) {
        containers.delete(id);
        if (!transaction.local) removed.add(id);
      }
    }
  };
  doc.on('afterTransaction', check);
  return { removed, stop: () => doc.off('afterTransaction', check) };
};
