// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
vi.stubGlobal('ClipboardEvent', globalThis.ClipboardEvent ?? class extends Event {});
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { pasteByKind } = await import('~/modules/common/blocknote/paste-handler');

// A media element fetches its file once it belongs to the page's document. One moved there from the document a parse
// reads in tells its host about the content
const movedIn: string[] = [];
const record = (target: Node, nodes: unknown[]) => {
  if ((target.nodeType === Node.DOCUMENT_NODE ? target : target.ownerDocument) !== document) return;
  for (const node of nodes)
    if (node instanceof Element && node.ownerDocument !== document)
      for (const element of [node, ...node.querySelectorAll('img, video, audio, source')])
        if (/^(IMG|VIDEO|AUDIO|SOURCE)$/.test(element.tagName)) movedIn.push(element.getAttribute('src') ?? '');
};
const watch = (prototype: object, names: string[]) => {
  for (const name of names) {
    const original = Reflect.get(prototype, name) as (...args: unknown[]) => unknown;
    Reflect.set(prototype, name, function (this: Node, ...args: unknown[]) {
      record(this, name === 'insertAdjacentElement' ? [args[1]] : args);
      return original.apply(this, args);
    });
  }
};
watch(Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']);
watch(Element.prototype, ['append', 'prepend', 'after', 'before', 'replaceWith', 'insertAdjacentElement']);

const editor = BlockNoteEditor.create({ schema: customSchema, pasteHandler: (context) => pasteByKind(context, undefined, 40) });
editor.mount(document.body.appendChild(document.createElement('div')));

const paste = (text: string) => {
  editor.replaceBlocks(editor.document, [{ type: 'paragraph' }]);
  editor.setTextCursorPosition(editor.document[0], 'end');
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? text : '') } });
  editor.prosemirrorView?.dom.dispatchEvent(event);
  return editor.document;
};

const image = 'https://outside.test/a.png';
const listItemHtml = `<ul><li>item <img src="${image}" alt="x"></li></ul>`;
const toggleHtml = `<details><summary>more</summary><p>inside <img src="${image}" alt="x"></p></details>`;
const listItemMarkdown = `- item ![x](${image})\n- next`;
const toggleMarkdown = `# Notes\n\n<details><summary>more</summary><img src="${image}" alt="x"></details>\n\nafter`;

// BlockNote's parse copied a list item's or a toggle's content into an element of the page, where an image was fetched at
// once: the host of pasted content learned of every paste, every "Put in" and every failed upload's fallback of it
// biome-ignore format: one case a line reads as a table
describe('BlockNote parsing pasted content', () => {
  it.each([
    ['an image in a list item, as HTML', () => editor.tryParseHTMLToBlocks(listItemHtml), 'bulletListItem'],
    ['an image in a toggle, as HTML', () => editor.tryParseHTMLToBlocks(toggleHtml), 'toggleListItem'],
    ['an image after a nested list, as HTML', () => editor.tryParseHTMLToBlocks(`<ul><li>a<ul><li>b</li></ul><img src="${image}" alt="x"></li></ul>`), 'bulletListItem'],
    ['an image in a list item, as Markdown', () => editor.tryParseMarkdownToBlocks(listItemMarkdown), 'bulletListItem'],
    ['an image in a toggle, as Markdown', () => editor.tryParseMarkdownToBlocks(toggleMarkdown), 'toggleListItem'],
    ['an image in a list item, pasted', () => paste(listItemMarkdown), 'bulletListItem'],
    ['an image in a toggle, pasted', () => paste(toggleMarkdown), 'toggleListItem'],
  ])('must not move media into the page: %s', (_name, parse, type) => {
    movedIn.length = 0;
    const types: string[] = parse().map((block) => block.type);
    expect([types.includes(type), movedIn]).toEqual([true, []]);
  });
});
