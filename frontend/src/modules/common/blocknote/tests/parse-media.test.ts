// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core';
import { describe, expect, it, vi } from 'vitest';
import { pasteEvent } from '~/modules/common/blocknote/tests/editor-harness';
import { watchPageMedia } from '~/modules/common/blocknote/tests/page-media';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});

const fetched = watchPageMedia(/outside\.test/);

const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { pasteByKind } = await import('~/modules/common/blocknote/paste-handler');

const editor = BlockNoteEditor.create({ schema: customSchema, pasteHandler: (context) => pasteByKind(context, undefined, 40) });
editor.mount(document.body.appendChild(document.createElement('div')));

const paste = (text: string) => {
  editor.replaceBlocks(editor.document, [{ type: 'paragraph' }]);
  editor.setTextCursorPosition(editor.document[0], 'end');
  pasteEvent(editor, { 'text/plain': text });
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
    fetched.length = 0;
    const types: string[] = parse().map((block) => block.type);
    expect([types.includes(type), fetched]).toEqual([true, []]);
  });
});
