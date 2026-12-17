// review:unreviewed

import { type Mark, type Node, Schema } from 'prosemirror-model';
import type { DocBlock, DocItem, DocList, InlineText } from '~/modules/page/inline-editor/doc-blocks';

/** Renders the same elements as the page, which its `prose` styles then match. */
const spec = {
  nodes: {
    doc: { content: 'block+' },
    cellDoc: { content: 'cell' },
    paragraph: { group: 'block', content: 'inline*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] as const },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { depth: { default: 2 } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((depth) => ({ tag: `h${depth}`, attrs: { depth } })),
      toDOM: (node: Node) => [`h${node.attrs.depth}`, 0] as const,
    },
    list: {
      group: 'block',
      content: 'item+',
      attrs: { start: { default: null }, loose: { default: false } },
      parseDOM: [{ tag: 'ul' }, { tag: 'ol', attrs: { start: 1 } }],
      toDOM: (node: Node) => (node.attrs.start === null ? (['ul', 0] as const) : (['ol', { start: node.attrs.start }, 0] as const)),
    },
    item: { content: 'itemText list*', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] as const },
    itemText: { content: 'inline*', toDOM: () => ['div', 0] as const },
    cell: { content: 'inline*', toDOM: () => ['div', 0] as const },
    text: { group: 'inline' },
  },
  // The order is the one the server writes marks in; the link comes first to wrap them.
  marks: {
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom: HTMLElement) => ({ href: dom.getAttribute('href'), title: dom.getAttribute('title') }) }],
      toDOM: (mark: Mark) => ['a', { href: mark.attrs.href, title: mark.attrs.title }, 0] as const,
    },
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] as const },
    emphasis: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] as const },
    code: { parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] as const },
  },
};

const blocksSchema = new Schema(spec);
const cellSchema = new Schema({ ...spec, topNode: 'cellDoc' });

const styleMarks = ['strong', 'emphasis', 'code'] as const;

export function blocksToDoc(blocks: DocBlock[]): Node {
  const schema = blocks.some((block) => block.type === 'cell') ? cellSchema : blocksSchema;
  const texts = (inline: InlineText[]) =>
    inline.map(({ text, marks, link }) =>
      schema.text(text, [...(link ? [schema.mark('link', link)] : []), ...marks.map((mark) => schema.mark(mark))]),
    );
  const list = ({ start, loose, items }: DocList): Node => schema.node('list', { start, loose }, items.map(item));
  const item = ({ text, lists }: DocItem): Node => schema.node('item', null, [schema.node('itemText', null, texts(text)), ...lists.map(list)]);
  const nodes = blocks.map((block) => {
    if (block.type === 'list') return list(block);
    return schema.node(block.type, block.type === 'heading' ? { depth: block.depth } : null, texts(block.text));
  });
  return schema.topNodeType.createChecked(null, nodes.length ? nodes : schema.node('paragraph'));
}

export const childrenOf = (node: Node): Node[] => Array.from({ length: node.childCount }, (_, index) => node.child(index));

export function docToBlocks(doc: Node): DocBlock[] {
  const texts = (node: Node): InlineText[] =>
    childrenOf(node).map((child) => {
      const link = child.marks.find((mark) => mark.type.name === 'link');
      return {
        text: child.text ?? '',
        marks: styleMarks.filter((name) => child.marks.some((mark) => mark.type.name === name)),
        link: link ? { href: String(link.attrs.href), title: link.attrs.title } : null,
      };
    });
  const list = (node: Node): DocList => ({ type: 'list', start: node.attrs.start, loose: node.attrs.loose, items: childrenOf(node).map(item) });
  const item = (node: Node): DocItem => {
    const [text, ...lists] = childrenOf(node);
    return { text: texts(text), lists: lists.map(list) };
  };
  return childrenOf(doc).map((node) => {
    if (node.type.name === 'list') return list(node);
    if (node.type.name === 'heading') return { type: 'heading', depth: node.attrs.depth, text: texts(node) };
    return { type: node.type.name === 'cell' ? 'cell' : 'paragraph', text: texts(node) };
  });
}
