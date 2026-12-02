// @vitest-environment jsdom
import i18n from 'i18next';
import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Attachment } from 'sdk';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { BlockNoteContentApi } from '~/modules/common/blocknote/blocknote-editor';
import { watchPageMedia } from '~/modules/common/blocknote/tests/page-media';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const uploadAttachmentFiles = vi.fn();
vi.mock('~/modules/attachment/helpers/upload-file', () => ({ uploadAttachmentFiles: (files: File[]) => uploadAttachmentFiles(files) }));
const toaster = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster }));
const cachedAttachments: Attachment[] = [];
vi.mock('~/modules/attachment/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/attachment/query')>()),
  findAttachmentInCache: (matcher: string | ((attachment: Attachment) => boolean)) =>
    cachedAttachments.find((attachment) => (typeof matcher === 'string' ? attachment.id === matcher : matcher(attachment))),
}));
vi.stubGlobal('ClipboardEvent', globalThis.ClipboardEvent ?? class extends Event {});
vi.stubGlobal(
  'ResizeObserver',
  globalThis.ResizeObserver ??
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
);
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The host of a pasted picture learns of every paste that builds it in the page
const fetched = watchPageMedia(/outside\.test/);

const { appConfig } = await import('shared');
const { locales } = await import('~/lib/i18n-locales');
const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { blocksForText, excerptOf, formattedTextHeader, textFormatOf } = await import('~/modules/common/blocknote/helpers/text-file');
const { pictureTaker } = await import('~/modules/common/blocknote/helpers/pasted-media');
const { attachmentStorage } = await import('~/modules/attachment/offline/storage-service');
const { isMediaBlock } = await import('~/modules/common/blocknote/types');

const organizationId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const ownAttachmentId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';
const media = { organizationId, tenantId: 'tenant-1', upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() } };

const rowOf = (file: File, index: number) =>
  ({
    id: `0199a1b2-c3d4-7e5f-8a6b-00000000000${index}`,
    filename: file.name,
    contentType: file.type,
    size: file.size,
    keys: { original: `${organizationId}/user/${file.name}` },
    publicBucket: false,
  }) as Attachment;

type Editor = CustomBlockNoteEditor;
type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: Editor } } } };

let container: HTMLDivElement;
let root: Root;
beforeAll(() => i18n.init({ lng: 'en', resources: locales, ns: ['c', 'error'], defaultNS: 'c' }));
beforeEach(() => {
  uploadAttachmentFiles.mockReset();
  uploadAttachmentFiles.mockImplementation(async (files: File[]) => files.map(rowOf));
  for (const toast of Object.values(toaster)) toast.mockReset();
  cachedAttachments.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetched.length = 0;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

/** The app's editor with attachment rows, pasted content past `maxLines` lines becoming a file. */
const contentApiRef = createRef<BlockNoteContentApi>();
const renderEditor = async (maxLines = 2, collaboration?: Parameters<typeof BlockNote>[0]['collaboration']) => {
  await act(async () =>
    root.render(createElement(BlockNote, { id: 'doc', updateData: () => {}, media, pastedTextMaxLines: maxLines, collaboration, contentApiRef })),
  );
  const editor = container.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as Editor;
  await act(async () => editor.setTextCursorPosition(editor.document[editor.document.length - 1], 'end'));
  return editor;
};

const paste = (editor: Editor, data: Record<string, string>, files: File[] = []) =>
  act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const types = [...Object.keys(data), ...(files.length > 0 ? ['Files'] : [])];
    Object.defineProperty(event, 'clipboardData', {
      value: {
        types,
        getData: (type: string) => data[type] ?? '',
        files,
        items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
      },
    });
    editor.prosemirrorView?.dom.dispatchEvent(event);
  });

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

type Part = { type: string; text?: string; href?: string; content?: Part[] };
/** Each block as its type, its text and the address of a link in it, nested blocks after it a `>` deeper. */
const lines = (blocks: { type?: string; content?: unknown; children?: unknown[] }[], depth = ''): string[] =>
  blocks.flatMap((block) => {
    const parts = Array.isArray(block.content) ? (block.content as Part[]) : [];
    const text = parts.map((part) => part.text ?? (part.content ?? []).map((inner) => inner.text).join('')).join('');
    const href = parts.find((part) => part.type === 'link')?.href;
    return [`${depth}${[block.type, text, href].filter(Boolean).join(' ')}`, ...lines((block.children ?? []) as never, `${depth}>`)];
  });

/** A block's text with each link written as Markdown writes it: where a link starts and ends shows. */
const inline = (block: { content?: unknown }) =>
  (Array.isArray(block.content) ? (block.content as Part[]) : [])
    .map((part) => (part.type === 'link' ? `[${(part.content ?? []).map((inner) => inner.text).join('')}](${part.href})` : part.text))
    .join('');

/** The document's lines, less the empty paragraph a paste leaves the caret in. */
const documentLines = (editor: Editor) => {
  const all = lines(editor.document);
  while (all[all.length - 1] === 'paragraph') all.pop();
  return all;
};

const uploadedFile = async (name: RegExp) => {
  const file = uploadAttachmentFiles.mock.calls.flat(2).find((candidate: File) => name.test(candidate.name)) as File | undefined;
  return file && { name: file.name, text: await file.text() };
};

const png = (bytes: number) => Buffer.from(Uint8Array.from({ length: bytes }, (_, index) => index % 251)).toString('base64');

// Modelled on what each source writes, as study 8 of the large-pastes follow-ups lists them
const docsHtml = [
  '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-3f2a1b7c">',
  '<h2 dir="ltr"><span style="font-size:16pt;font-weight:400;">Freeze plan</span></h2>',
  '<p dir="ltr"><span style="font-weight:400;">The freeze starts on Monday.</span></p><br>',
  '<p dir="ltr"><span><span style="display:inline-block;"><img src="https://outside.test/docs/chart.png" width="602" height="339"></span></span></p><br>',
  '<p dir="ltr"><span style="font-weight:700;">Every change</span><span style="font-weight:400;"> needs a second review.</span></p>',
  '</b>',
].join('');
const docsText = 'Freeze plan\nThe freeze starts on Monday.\n\nEvery change needs a second review.';
const webHtml =
  '<h2>Freeze plan</h2><p>Read this before the freeze.</p><img src="https://outside.test/web/chart.png" alt="Release chart"><p>Source: docs.example.com</p>';
const webText = 'Freeze plan\nRead this before the freeze.\nSource: docs.example.com';
const wordHtml = [
  '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta name=ProgId content=Word.Document></head><body>',
  '<h2>Freeze plan<o:p></o:p></h2>',
  "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>Ana owns the API schema<o:p></o:p></p>",
  "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>·<span>&nbsp;</span></span>Joost owns the migrations<o:p></o:p></p>",
  '<p class=MsoNormal><img width=602 height=339 src="file:///C:/Users/ana/AppData/Local/Temp/msohtmlclip1/01/clip_image002.png"><o:p></o:p></p>',
  '</body></html>',
].join('');
const wordText = 'Freeze plan\nAna owns the API schema\nJoost owns the migrations';

describe('long formatted text with pictures', () => {
  // Formatted text holding a picture, and all of Word's and Google Docs', went in as hundreds of blocks however long it was,
  // each picture a row that showed nothing: a long Docs paste passed what the server takes
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a web page, whose Markdown reads back', webHtml, webText, 'Freeze plan.md', /\n\[Release chart\]\(https:\/\/outside\.test\/web\/chart\.png\)\n/],
    ["Word, its lists read as Word's own paste reads them", wordHtml, wordText, 'Freeze plan.md', /\n\* Ana owns the API schema\n\* Joost owns the migrations\n/],
    ["Word's picture on this computer", wordHtml, wordText, 'Freeze plan.md', /\nImage not copied\n/],
    ['Google Docs, whose blank lines Markdown cannot hold', docsHtml, docsText, 'Freeze plan.html', /<a href="https:\/\/outside\.test\/docs\/chart\.png"[^>]*>Image from outside\.test<\/a>/],
  ] as [string, string, string, string, RegExp][])('must not go in as blocks past the line limit: %s becomes one file, its pictures lines in it', async (_name, html, text, name, holds) => {
    const editor = await renderEditor();
    await paste(editor, { 'text/html': html, 'text/plain': text });
    await settle();

    const file = await uploadedFile(/^Freeze plan\./);
    expect([editor.document.filter(isMediaBlock).map((block) => block.props.name), file?.name, holds.test(file?.text ?? ''), fetched]).toEqual([
      [name],
      name,
      true,
      [],
    ]);
  });

  it('puts in from a file of formatted text what an inline paste of it gives, its pictures as links', async () => {
    const editor = await renderEditor();
    await paste(editor, { 'text/html': docsHtml, 'text/plain': docsText });
    await settle();
    const file = await uploadedFile(/\.html$/);
    const format = file && textFormatOf(file.name, 'text/html', file.text);
    const putIn = format && file && blocksForText(editor, format, file.text);
    await act(async () => root.unmount());

    root = createRoot(container);
    const inline = await renderEditor(1000);
    await paste(inline, { 'text/html': docsHtml, 'text/plain': docsText });
    expect([format, lines(putIn ?? []), fetched]).toEqual([{ type: 'formatted' }, documentLines(inline), []]);
  });

  // BlockNote's lossy HTML writes a list item's nested blocks as blocks after it: "Put in" and a failed upload's fallback un-nested them
  it('must not un-nest a list item\'s blocks in a file of formatted text: "Put in" gives what an inline paste of it gives', async () => {
    const html = [
      '<h2>Release</h2><p>Read <u>this</u> first.</p>',
      '<ul><li><p>Ship the build</p><p>a second paragraph of the item</p></li><li>Run it<pre><code>npm run build</code></pre></li>',
      '<li>See the chart<img src="https://outside.test/li.png" alt="chart"></li></ul><p>end</p>',
    ].join('');
    const text = 'Release\nRead this first.\nShip the build\nRun it\nend';
    const editor = await renderEditor();
    await paste(editor, { 'text/html': html, 'text/plain': text });
    await settle();
    const file = await uploadedFile(/\.html$/);
    const format = file && textFormatOf(file.name, 'text/html', file.text);
    const putIn = format && file && blocksForText(editor, format, file.text);
    await act(async () => root.unmount());

    root = createRoot(container);
    const inlineEditor = await renderEditor(1000);
    await paste(inlineEditor, { 'text/html': html, 'text/plain': text });
    expect([format, lines(putIn ?? []), fetched]).toEqual([{ type: 'formatted' }, documentLines(inlineEditor), []]);
  });

  // The excerpt kept whole lines after an 81-character header: a first element longer than about 320 characters left only the header
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a long first paragraph', `<p>${'The freeze starts on Monday and lasts until the release is tagged. '.repeat(8)}</p><p>Every <u>change</u> needs a review.</p><p>end</p>`, 'The freeze starts on Monday'],
    ['a whole list first', `<ul>${Array.from({ length: 12 }, (_, item) => `<li>Item ${item} of the list, which a person reads first</li>`).join('')}</ul><p>Every <u>change</u> needs a review.</p>`, 'Item 0 of the list'],
    ['a list whose items hold blocks', '<ul><li><p>Ship the build</p><p>a second paragraph</p></li></ul><p>Every <u>change</u> needs a review.</p><p>end</p>', 'Ship the build'],
  ])('must not show an empty preview for a file of formatted text: %s', async (_name, html, start) => {
    const editor = await renderEditor();
    await paste(editor, { 'text/html': html, 'text/plain': 'one\ntwo\nthree\nfour' });
    await settle();
    const preview = container.querySelector('.bn-file-preview');
    expect([(await uploadedFile(/\.html$/))?.name.endsWith('.html'), preview?.textContent?.includes(start)]).toEqual([true, true]);
  });

  // A cut inside an item's tag kept the item, closed again with nothing in it: an empty bullet ended the preview
  it('must not end the excerpt of a long first element with an empty element where it is cut', () => {
    const items = Array.from({ length: 12 }, (_, item) => `<li><p>Item ${item} of the list</p></li>`).join('');
    const excerpt = excerptOf(`${formattedTextHeader}\n<ul>${items}</ul>\n`, { type: 'code', language: 'html' });
    const { body } = new DOMParser().parseFromString(excerpt, 'text/html');
    expect([
      body.querySelectorAll('li').length > 5,
      [...body.querySelectorAll('li, p')].filter((element) => !element.textContent?.trim()).length,
    ]).toEqual([true, 0]);
  });

  // The cut's clean-up of empty elements took every line break of the cut element, which holds no text: Slack's lines ran together
  it('must not run the lines of a cut first element together: its line breaks stay', () => {
    const lines = Array.from({ length: 30 }, (_, line) => `Line ${line} of the chat`).join('<br>');
    const excerpt = excerptOf(`${formattedTextHeader}\n<p>${lines}</p>\n`, { type: 'code', language: 'html' });
    expect([(excerpt.match(/<br>/g)?.length ?? 0) > 5, excerpt.includes('Line 0 of the chat<br>Line 1')]).toEqual([true, true]);
  });

  // A cut between the two halves of a character left half of it, which no text holds, in the stored excerpt
  it('must not cut a character in two in the excerpt of a long first element', () => {
    const excerpt = excerptOf(`${formattedTextHeader}\n<p>${'🎉'.repeat(300)}</p>\n`, { type: 'code', language: 'html' });
    expect([excerpt.includes('🎉'), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(excerpt)]).toEqual([true, false]);
  });

  // An `.html` anyone may upload kept script and style text in the excerpt the description stores, and bare text kept none
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['script, style and a template', '<script>steal()</script><style>p{color:red}</style><template><p>t</p></template><title>title</title><p>Real text</p>', 'Real text', /steal|color:red|<template|title/],
    ['bare text', 'Just some words a person wrote', 'Just some words a person wrote', /<script/],
  ])('must keep in the excerpt of an .html what it shows and nothing else: %s', (_name, body, kept, left) => {
    const excerpt = excerptOf(`${formattedTextHeader}\n${body}\n`, { type: 'code', language: 'html' });
    expect([excerpt.includes(kept), left.test(excerpt)]).toEqual([true, false]);
  });

  // The full HTML a list item's nested blocks were written in carried the editor's controls and ids, about five times the size
  it("must not write the editor's controls into a file of formatted text: a list item's nested blocks read back from its lossy HTML", async () => {
    const html =
      '<h2>Release</h2><p>Read <u>this</u> first.</p><ul><li><p>Ship the build</p><p>a second paragraph</p></li><li>Run it<pre><code>npm run build</code></pre></li></ul><p>end</p>';
    const editor = await renderEditor();
    await paste(editor, { 'text/html': html, 'text/plain': 'Release\nRead this first.\nShip the build\nRun it\nend' });
    await settle();
    const file = await uploadedFile(/\.html$/);
    const putIn = file && blocksForText(editor, { type: 'formatted' }, file.text);
    expect([/data-node-type|data-id=|<button|<svg/.test(file?.text ?? ''), lines(putIn ?? []).filter((line) => line.startsWith('>'))]).toEqual([
      false,
      ['>paragraph a second paragraph', '>codeBlock npm run build'],
    ]);
  });

  it("must not write the editor's controls where only BlockNote's full HTML keeps the nesting: a paragraph's nested blocks", async () => {
    const block = (content: string, children = '') =>
      `<div class="bn-block-outer" data-node-type="blockOuter"><div class="bn-block" data-node-type="blockContainer">${content}${children && `<div class="bn-block-group" data-node-type="blockGroup">${children}</div>`}</div></div>`;
    const html = `<div class="bn-block-group" data-node-type="blockGroup">${block(
      '<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">parent <u>u</u></p></div>',
      block('<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">child</p></div>') +
        block(`<div class="bn-block-content" data-content-type="image" data-url="${ownAttachmentId}" data-name="own"></div>`),
    )}</div>`;
    const editor = await renderEditor();
    await paste(editor, { 'text/html': html, 'text/plain': 'parent\nchild\nthree\nfour' });
    await settle();
    const file = await uploadedFile(/\.html$/);
    const putIn = file && blocksForText(editor, { type: 'formatted' }, file.text);
    // The class a block's text is read from stays
    expect([/data-id=|<button|<svg|class="(?!bn-inline-content")/.test(file?.text ?? ''), lines(putIn ?? [])]).toEqual([
      false,
      ['paragraph parent u', '>paragraph child', '>image'],
    ]);
  });

  // A `blob:` picture whose read failed left no trace in the file
  it('must not lose a picture of a long paste without a word: one whose bytes cannot be read is named as not copied in the file', async () => {
    const read = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const editor = await renderEditor();
    await paste(editor, {
      'text/html': `<h2>Load test</h2><p>Requests stayed under the limit.</p><img src="blob:${location.origin}/1b2c3d4e-0000" alt="lost.png"><p>Latency stayed flat.</p>`,
      'text/plain': 'Load test\nRequests stayed under the limit.\nLatency stayed flat.',
    });
    await vi.waitFor(() => expect(uploadAttachmentFiles).toHaveBeenCalled());
    read.mockRestore();
    expect((await uploadedFile(/\.md$/))?.text.includes('Image not copied: lost.png')).toBe(true);
  });

  // Its fallback was measured on the pasted HTML, eight times its Markdown for Google Docs: past 200 KB a failed upload left nothing
  it("must not drop a long paste whose upload fails by its pasted HTML's size: its file's content is what goes in", async () => {
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    const editor = await renderEditor();
    const padding = 'x'.repeat(2000);
    const rows = Array.from({ length: 120 }, (_, row) => `<p class="${padding}">Line ${row}</p>`);
    await paste(editor, {
      'text/html': `<h2>Notes</h2>${rows.join('')}`,
      'text/plain': ['Notes', ...rows.map((_, row) => `Line ${row}`)].join('\n'),
    });
    await vi.waitFor(() => expect(editor.document.filter(isMediaBlock)).toEqual([]));

    expect(lines(editor.document).slice(0, 3)).toEqual(['heading Notes', 'paragraph Line 0', 'paragraph Line 1']);
  });
});

describe('a picture from another site in a short paste', () => {
  // It went in as an image block that showed a grey row to editors and nothing to readers, kept its address in the
  // collaborative document for every later copy to fetch, and warned at every opening of the card
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['named by its alternative text', { 'text/html': '<p>Read this.</p><img src="https://outside.test/a.png" alt="Release chart"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Release chart https://outside.test/a.png', 'paragraph Source']],
    ['without one, by its host', { 'text/html': '<p>Read this.</p><img src="https://outside.test/a.png"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Image from outside.test https://outside.test/a.png', 'paragraph Source']],
    ['its caption on the line after', { 'text/html': '<figure><img src="https://outside.test/w.png" alt="Weekly load"><figcaption>Figure 1</figcaption></figure><p>end</p>' }, ['paragraph Weekly load https://outside.test/w.png', 'paragraph Figure 1', 'paragraph end']],
    ['a video', { 'text/html': '<p>Watch.</p><video src="https://outside.test/v.mp4"></video><p>end</p>' }, ['paragraph Watch.', 'paragraph Video from outside.test https://outside.test/v.mp4', 'paragraph end']],
    ['in Markdown', { 'text/plain': '# Notes\n\n![Diagram](https://outside.test/md.png)\n\nend' }, ['heading Notes', 'paragraph Diagram https://outside.test/md.png', 'paragraph end']],
    ['on this computer, as its name alone', { 'text/html': '<p>Read this.</p><img src="file:///Users/ana/clip.png" alt="clip.png"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Image not copied: clip.png', 'paragraph Source']],
    ['a tracking pixel, left out', { 'text/html': '<p>Read this.</p><img src="https://outside.test/open.gif" width="1" height="1"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Source']],
    ['the app\'s own picture, kept', { 'text/plain': `# Notes\n\n![own](${ownAttachmentId})\n\nend` }, ['heading Notes', 'image', 'paragraph end']],
  ])('must not keep it as a block that shows nothing: %s becomes a line', async (_name, data, expected) => {
    const editor = await renderEditor(40);
    await paste(editor, data);
    await settle();
    await act(async () => contentApiRef.current?.commit());

    expect([documentLines(editor), fetched, toaster.warning.mock.calls]).toEqual([expected, [], []]);
  });
});

// Every line the paste writes for media of another site, and every caption, kept its text out of Tiptap's link paste rule only
// where no part of it read as an address: the host in "Image from lh7-rt.googleusercontent.com", a name such as `clip.mp4` or
// "Screenshot of example.com" became a link of its own to that host
describe('the lines written for media from other sites', () => {
  const pictures = [
    ['image', 'https://lh7-rt.googleusercontent.com/docsz/a.png', ''],
    ['image', 'https://cdn.example.com/a.png', 'clip.mp4'],
    ['image', 'https://cdn.example.com/b.png', 'Screenshot of example.com'],
    ['image', 'file:///Users/ana/clip.png', 'demo.mp4'],
    ['video', 'https://cdn.example.com/talk.mp4', 'talk.mp4'],
  ];
  const written = [
    'Notes on example.com',
    '[Image from lh7-rt.googleusercontent.com](https://lh7-rt.googleusercontent.com/docsz/a.png)',
    '[clip.mp4](https://cdn.example.com/a.png)',
    '[Screenshot of example.com](https://cdn.example.com/b.png)',
    'Image not copied: demo.mp4',
    '[talk.mp4](https://cdn.example.com/talk.mp4)',
  ];
  const internalBlock = ([type, url, name]: string[], index: number) =>
    `<div class="bn-block-outer" data-node-type="blockOuter" data-id="b${index}"><div class="bn-block" data-node-type="blockContainer" data-id="b${index}"><div class="bn-block-content" data-content-type="${type}" data-url="${url}" data-name="${name}"></div></div></div>`;
  const htmlOf = ([type, url, name]: string[]) =>
    type === 'video' ? `<video src="${url}" data-name="${name}"></video>` : `<img src="${url}" alt="${name}">`;

  // biome-ignore format: one case a line reads as a table
  it.each([
    ['formatted text', { 'text/html': `<p>Notes on example.com</p>${pictures.map(htmlOf).join('')}` }],
    ['blocks copied in another card', {
      'blocknote/html': `<div class="bn-block-group" data-node-type="blockGroup"><div class="bn-block-outer" data-node-type="blockOuter" data-id="p"><div class="bn-block" data-node-type="blockContainer" data-id="p"><div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">Notes on example.com</p></div></div></div>${pictures.map(internalBlock).join('')}</div>`,
      'text/html': '<p>Notes on example.com</p>',
      'text/plain': 'Notes on example.com',
    }],
  ])('must not let a paste link a part of a line it wrote: %s', async (_name, data) => {
    const editor = await renderEditor(40);
    await paste(editor, data);
    await settle();

    const kept = editor.document.filter((block) => block.type === 'paragraph' && inline(block));
    // The pasted text itself still gets its address linked
    expect([inline(kept[0]).startsWith('Notes on [example.com](http'), kept.slice(1).map(inline)]).toEqual([true, written.slice(1)]);
  });
});

// The written lines were given back their link over their whole block: text a second paste joined to one in the same task got it too
describe('a line written for media and joined by the next paste', () => {
  it('must not link the text a paste joins to a written line', async () => {
    const editor = await renderEditor(40);
    await act(async () => {
      for (const html of ['<p>a</p><img src="https://cdn.example.com/a.png" alt="chart">', '<p>more words</p><p>next</p>']) {
        const event = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', {
          value: { types: ['text/html'], getData: (type: string) => (type === 'text/html' ? html : ''), files: [], items: [] },
        });
        editor.prosemirrorView?.dom.dispatchEvent(event);
      }
    });
    await settle();
    expect(editor.document.map(inline).filter(Boolean)).toEqual(['a', '[chart](https://cdn.example.com/a.png)more words', 'next']);
  });
});

describe('pictures whose bytes the clipboard holds', () => {
  // A notebook's plot went in as a `data:` address: the collaborative document carried it whole in every update, and the
  // stored description dropped it
  it('must not keep a pasted picture inside the document: a data: picture is uploaded at its place', async () => {
    const editor = await renderEditor(40);
    const bytes = Buffer.from(png(300), 'base64');
    await paste(editor, {
      'text/html': `<p>Requests stayed under the limit.</p><div class="jp-RenderedImage"><img src="data:image/png;base64,${png(300)}"></div><p>Latency stayed flat.</p>`,
    });
    await settle();

    const [uploaded] = uploadAttachmentFiles.mock.calls.flat(2) as File[];
    expect([
      uploaded && [uploaded.name, uploaded.type, uploaded.size, Buffer.from(await uploaded.arrayBuffer()).equals(bytes)],
      documentLines(editor),
      JSON.stringify(editor.document).includes('data:'),
    ]).toEqual([
      ['Pasted image 1.png', 'image/png', 300, true],
      ['paragraph Requests stayed under the limit.', 'image', 'paragraph Latency stayed flat.'],
      false,
    ]);
  });

  it("must not keep a blob: picture's address, which dies with the page: one this page made is uploaded, another page's is not copied", async () => {
    const own = `blob:${location.origin}/1b2c3d4e-5f6a-7b8c-9d0e-1f2a3b4c5d60`;
    const picture = new Blob([Buffer.from(png(300), 'base64')], { type: 'image/png' });
    const read = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) =>
        String(url) === own ? ({ ok: true, blob: async () => picture } as Response) : Promise.reject(new TypeError('Failed to fetch')),
      );
    const editor = await renderEditor(40);
    await paste(editor, {
      'text/html': `<div>before</div><div><img src="${own}" alt="release-chart.png"></div><div><img src="blob:https://other.example/1b2c3d4e" alt="other.png"></div><div>after</div>`,
    });
    await vi.waitFor(() => expect(uploadAttachmentFiles).toHaveBeenCalled());
    read.mockRestore();

    const [uploaded] = uploadAttachmentFiles.mock.calls.flat(2) as File[];
    expect([uploaded?.name, documentLines(editor), JSON.stringify(editor.document).includes('blob:')]).toEqual([
      'release-chart.png',
      ['paragraph before', 'image', 'paragraph Image not copied: other.png', 'paragraph after'],
      false,
    ]);
  });

  it('must not keep the plot of a long notebook paste in its file: it is uploaded beside it', async () => {
    const editor = await renderEditor();
    await paste(editor, {
      'text/html': `<h2>Load test</h2><p>Requests stayed under the limit.</p><img src="data:image/png;base64,${png(300)}"><p>Latency stayed flat.</p>`,
      'text/plain': 'Load test\nRequests stayed under the limit.\nLatency stayed flat.',
    });
    await settle();

    const uploads = uploadAttachmentFiles.mock.calls.flat(2) as File[];
    expect([
      uploads.map((file) => file.name),
      (await uploads[0]?.text())?.includes('data:'),
      editor.document.filter(isMediaBlock).map((block) => block.type),
    ]).toEqual([['Load test.md', 'Pasted image 1.png'], false, ['file', 'image']]);
  });

  // Each picture took an upload of its own, each spending a token of the upload limiter
  it('must not upload the pictures of one short paste one by one: they go up together, each at its place', async () => {
    const editor = await renderEditor(40);
    await paste(editor, {
      'text/html': `<p>first</p><img src="data:image/png;base64,${png(300)}"><p>second</p><img src="data:image/gif;base64,${png(400)}"><p>third</p>`,
    });
    await settle();

    expect([uploadAttachmentFiles.mock.calls.map((call) => call[0].map((file: File) => file.name)), documentLines(editor)]).toEqual([
      [['Pasted image 1.png', 'Pasted image 2.gif']],
      ['paragraph first', 'image', 'paragraph second', 'image', 'paragraph third'],
    ]);
  });

  // A name brought odd characters into the file name: a type's subtype as its extension, a leading dot, a bidi control
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a type browsers wrote before PNG had its own', 'data:image/x-png;base64,', '', 'Pasted image 1.png'],
    ["Windows' icon type", 'data:image/vnd.microsoft.icon;base64,', '', 'Pasted image 1.ico'],
    ['a type without a subtype', 'data:image/;base64,', '', undefined],
    ['a name of dots', 'data:image/png;base64,', '..', 'Pasted image 1.png'],
    ['a name that hides its end behind a bidi control', 'data:image/png;base64,', 'invoice\u202Egnp.exe', 'invoicegnp.exe.png'],
    ['a name with an extension of its own', 'data:image/jpeg;base64,', 'chart.jpeg', 'chart.jpg'],
  ])('must not name a pasted picture by what its type or name brings: %s', async (_name, address, name, fileName) => {
    const taken = pictureTaker(20)({ type: 'image', props: { url: `${address}${png(300)}`, name } });
    expect((await taken?.file)?.name).toBe(fileName);
  });

  it('must not refuse a picture of exactly the upload limit by the padding of its address', async () => {
    const { maxFileSize } = appConfig.uppy.defaultRestrictions;
    appConfig.uppy.defaultRestrictions.maxFileSize = 299;
    try {
      const taken = pictureTaker(20)({ type: 'image', props: { url: `data:image/png;base64,${png(299)}`, name: '' } });
      expect((await taken?.file)?.size).toBe(299);
    } finally {
      appConfig.uppy.defaultRestrictions.maxFileSize = maxFileSize;
    }
  });

  // A picture of the app's own storage became a link that kept its signature, readable by everyone who reads the task
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a private file of this organization the page knows', `https://cella-shared-private.s3.nl-ams.scw.cloud/${organizationId}/user/shot.png?X-Amz-Expires=7200&X-Amz-Signature=abc123`, true, 'image'],
    ['a private file the page does not know', `https://cella-shared-private.s3.nl-ams.scw.cloud/${organizationId}/user/other.png?X-Amz-Signature=abc123`, false, 'paragraph Image not copied: shot'],
    ["another organization's public file", 'https://cella-shared-public.s3.nl-ams.scw.cloud/0199a1b2-c3d4-7e5f-8a6b-000000000000/user/shot.png', false, 'paragraph Image not copied: shot'],
  ])("must not write a link to the app's own storage: %s", async (_name, url, cached, line) => {
    if (cached) cachedAttachments.push({ ...rowOf(new File(['x'], 'shot.png', { type: 'image/png' }), 9), organizationId } as Attachment);
    const editor = await renderEditor(40);
    await paste(editor, { 'text/html': `<p>before</p><img src="${url}" alt="shot"><p>after</p>` });
    await settle();
    const picture = editor.document.find(isMediaBlock);
    expect([documentLines(editor), picture?.props.url ?? '', JSON.stringify(editor.document).includes('Signature')]).toEqual([
      ['paragraph before', line, 'paragraph after'],
      cached ? '0199a1b2-c3d4-7e5f-8a6b-000000000009' : '',
      false,
    ]);
  });

  it('must not upload again a picture this page shows of an attachment: its block names that attachment', async () => {
    const attachment = { ...rowOf(new File(['x'], 'shown.png', { type: 'image/png' }), 8), organizationId } as Attachment;
    cachedAttachments.push(attachment);
    const shown = `blob:${location.origin}/1b2c3d4e-5f6a-7b8c-9d0e-1f2a3b4c5d63`;
    const known = vi
      .spyOn(attachmentStorage, 'attachmentOfSharedBlobUrl')
      .mockImplementation((url: string) => (url === shown ? attachment.id : undefined));
    const editor = await renderEditor(40);
    await paste(editor, { 'text/html': `<p>before</p><img src="${shown}" alt="shown"><p>after</p>` });
    await settle();
    known.mockRestore();
    expect([uploadAttachmentFiles.mock.calls.length, editor.document.find(isMediaBlock)?.props.url]).toEqual([0, attachment.id]);
  });

  // The upload's blocks were taken to be the next blocks after the first place: where a guard refused them, the person's blocks
  // moved, one was lost, and the pictures went without a line
  it("must not move the person's blocks where the upload's blocks were refused: each picture's place says it was not copied", async () => {
    const { Plugin } = await import('prosemirror-state');
    let release: () => void = () => {};
    const picture = new Blob([Buffer.from(png(400), 'base64')], { type: 'image/png' });
    const read = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise((resolve) => (release = () => resolve({ ok: true, blob: async () => picture } as Response))));
    const editor = await renderEditor(40);
    let refuse = false;
    await act(async () => {
      const view = editor.prosemirrorView;
      // As the editor guard of another workstream: near the limit a change that makes the document larger is refused
      const guard = new Plugin({ filterTransaction: (tr) => !refuse || !tr.docChanged || tr.doc.content.size <= tr.before.content.size });
      view?.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, guard] }));
    });
    const first = `blob:${location.origin}/1b2c3d4e-5f6a-7b8c-9d0e-1f2a3b4c5d64`;
    await paste(editor, {
      'text/html': `<p>a</p><img src="${first}" alt="first"><p>b</p><p>c</p><p>d</p><img src="data:image/png;base64,${png(300)}" alt="second"><p>e</p>`,
    });
    refuse = true;
    await act(async () => release());
    await settle();
    read.mockRestore();
    expect([documentLines(editor).filter((line) => /^paragraph [a-e]$/.test(line)), editor.document.filter(isMediaBlock).length]).toEqual([
      ['paragraph a', 'paragraph b', 'paragraph c', 'paragraph d', 'paragraph e'],
      0,
    ]);
  });

  it('must not upload a picture past the upload limit: it is named as not copied', async () => {
    const { maxFileSize } = appConfig.uppy.defaultRestrictions;
    appConfig.uppy.defaultRestrictions.maxFileSize = 200;
    try {
      const editor = await renderEditor(40);
      await paste(editor, { 'text/html': `<p>before</p><img src="data:image/png;base64,${png(300)}" alt="plot"><p>after</p>` });
      await settle();
      expect([uploadAttachmentFiles.mock.calls.length, documentLines(editor)]).toEqual([
        0,
        ['paragraph before', 'paragraph Image not copied: plot', 'paragraph after'],
      ]);
    } finally {
      appConfig.uppy.defaultRestrictions.maxFileSize = maxFileSize;
    }
  });

  // "Copy image" puts the picture beside its tag: the file was passed over as a picture of formatted content, and the tag
  // went in as a block that showed nothing
  it('must not drop the picture "Copy image" hands over: the image file goes in, not its tag', async () => {
    const editor = await renderEditor(40);
    const picture = new File([Buffer.from(png(300), 'base64')], 'image.png', { type: 'image/png' });
    await paste(editor, { 'text/html': `<meta charset='utf-8'><img src="https://outside.test/a.png" alt="Release chart"/>` }, [picture]);
    await settle();

    expect([uploadAttachmentFiles.mock.calls, lines(editor.document).filter((line) => line !== 'paragraph')]).toEqual([[[[picture]]], ['image']]);
  });

  it('must not take a picture of copied content for the content: a table beside its picture goes in as the table', async () => {
    const editor = await renderEditor(40);
    const picture = new File([Buffer.from(png(300), 'base64')], 'image.png', { type: 'image/png' });
    await paste(editor, { 'text/html': '<table><tr><td>1</td><td>2</td></tr></table>', 'text/plain': '1\t2' }, [picture]);
    expect([uploadAttachmentFiles.mock.calls.length, editor.document[0].type]).toEqual([0, 'table']);
  });
});

describe('the warning for media from other sites', () => {
  // A card saves with the address left out, yet the warning said the save would be refused, to every editor at every opening
  it('must not tell a card that its save will be refused: it says the address is left out', async () => {
    const fragment = new Y.Doc().getXmlFragment('document-store');
    const editor = await renderEditor(40, { provider: {} as never, fragment, user: { name: 'a', color: '#000000' } });
    await act(async () => editor.replaceBlocks(editor.document, [{ type: 'image', props: { url: 'https://outside.test/a.png', name: 'a.png' } }]));
    await act(async () => contentApiRef.current?.commit());

    expect(toaster.warning.mock.calls.flat()).toEqual([i18n.t('error:untrusted_media_url_dropped')]);
  });
});
