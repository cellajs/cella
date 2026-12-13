// review:flipvanhaaren status:reviewed (2026-12-13, 0aaf7976)

import * as Y from 'yjs';

/** The first paragraph of the BlockNote fragment, and its text node once someone typed into it. */
function paragraphOf(doc: Y.Doc): { paragraph: Y.XmlElement | null; text: Y.XmlText | null } {
  const queue: (Y.XmlFragment | Y.XmlElement)[] = [doc.getXmlFragment('document-store')];
  for (let node = queue.shift(); node; node = queue.shift()) {
    for (const child of node.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === 'paragraph') {
        const text = child.toArray().find((node): node is Y.XmlText => node instanceof Y.XmlText) ?? null;
        return { paragraph: child, text };
      }
      queue.push(child);
    }
  }
  return { paragraph: null, text: null };
}

/** The text node people type into; null until `prepareParagraph` of one client reached this document. */
export const typedText = (doc: Y.Doc): Y.XmlText | null => paragraphOf(doc).text;

export const liveText = (doc: Y.Doc): string => typedText(doc)?.toString() ?? '';

/** Adds a text node to type into: in the seeded paragraph, or in a new block shaped like the relay's seed. */
export function prepareParagraph(doc: Y.Doc): void {
  const { paragraph, text } = paragraphOf(doc);
  if (text) return;
  doc.transact(() => {
    if (paragraph) {
      paragraph.insert(0, [new Y.XmlText('bench ')]);
      return;
    }
    const group = new Y.XmlElement('blockGroup');
    doc.getXmlFragment('document-store').insert(0, [group]);
    const container = new Y.XmlElement('blockContainer');
    group.insert(0, [container]);
    container.setAttribute('id', crypto.randomUUID());
    const block = new Y.XmlElement('paragraph');
    container.insert(0, [block]);
    block.setAttribute('backgroundColor', 'default');
    block.setAttribute('textColor', 'default');
    block.setAttribute('textAlignment', 'left');
    block.insert(0, [new Y.XmlText('bench ')]);
  });
}

/** The text of a stored BlockNote description, every block's inline content in order. */
export function descriptionText(description: string | null): string {
  if (!description) return '';
  let text = '';
  const visit = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const block of blocks as { content?: unknown; children?: unknown }[]) {
      if (Array.isArray(block.content))
        for (const item of block.content as { text?: unknown }[]) if (typeof item.text === 'string') text += item.text;
      visit(block.children);
    }
  };
  try {
    visit(JSON.parse(description));
  } catch {
    return '';
  }
  return text;
}
