// review:unreviewed

// @vitest-environment jsdom
import i18n from 'i18next';
import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Attachment } from 'sdk';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { BlockNoteContentApi } from '~/modules/common/blocknote/blocknote-editor';
import { editorIn, media, pasteEvent, tableRowsOf } from '~/modules/common/blocknote/tests/editor-harness';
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
// The paste limit the editor reads, which a test sets before it renders the editor.
const pasteLimit = vi.hoisted(() => ({ lines: 2 }));
vi.mock('~/modules/common/blocknote/helpers/pasted-text', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/common/blocknote/helpers/pasted-text')>()),
  get pastedTextMaxLines() {
    return pasteLimit.lines;
  },
}));
const cachedAttachments: Attachment[] = [];
vi.mock('~/modules/attachment/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/attachment/query')>()),
  findAttachmentInCache: (matcher: string | ((attachment: Attachment) => boolean)) =>
    cachedAttachments.find((attachment) => (typeof matcher === 'string' ? attachment.id === matcher : matcher(attachment))),
}));

const fetched = watchPageMedia(/outside\.test/);

const { appConfig } = await import('shared');
const { locales } = await import('~/lib/i18n-locales');
const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { blocksForText } = await import('~/modules/common/blocknote/helpers/text-blocks');
const { textFormatOf } = await import('~/modules/common/blocknote/helpers/text-file');
const { pictureTaker } = await import('~/modules/common/blocknote/helpers/pasted-media');
const { attachmentStorage } = await import('~/modules/attachment/offline/storage-service');
const { isMediaBlock } = await import('~/modules/common/blocknote/types');

const { organizationId } = media;
const ownAttachmentId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';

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

const contentApiRef = createRef<BlockNoteContentApi>();
const renderEditor = async (maxLines = 2, collaboration?: Parameters<typeof BlockNote>[0]['collaboration']) => {
  pasteLimit.lines = maxLines;
  await act(async () =>
    root.render(createElement(BlockNote, { id: 'doc', onCommit: () => {}, files: media, upload: media.upload, collaboration, contentApiRef })),
  );
  const editor = editorIn(container);
  await act(async () => editor.setTextCursorPosition(editor.document[editor.document.length - 1], 'end'));
  return editor;
};

const paste = (editor: Editor, data: Record<string, string>, files: File[] = []) => act(async () => pasteEvent(editor, data, files));

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

interface Part {
  type: string;
  text?: string;
  href?: string;
  content?: Part[];
}
interface LineBlock {
  type?: string;
  content?: unknown;
  children?: LineBlock[];
}
/** One line per block: its type, its text and its link's address; its cells' blocks follow one `|` deeper, nested blocks one `>`. */
const lines = (blocks: LineBlock[], depth = ''): string[] =>
  blocks.flatMap((block) => {
    const parts = Array.isArray(block.content) ? (block.content as Part[]) : [];
    const text = parts.map((part) => part.text ?? (part.content ?? []).map((inner) => inner.text).join('')).join('');
    const href = parts.find((part) => part.type === 'link')?.href;
    return [
      `${depth}${[block.type, text, href].filter(Boolean).join(' ')}`,
      ...lines(
        tableRowsOf(block).flatMap((row) => row.flatMap((cell) => cell.content)),
        `${depth}|`,
      ),
      ...lines(block.children ?? [], `${depth}>`),
    ];
  });

/** A block's text with each link in Markdown form, which shows where the link starts and ends. */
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

// Modelled on what each source writes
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
const listHtml = [
  '<h2>Release</h2><p>Read <u>this</u> first.</p>',
  '<ul><li><p>Ship the build</p><p>a second paragraph of the item</p></li><li>Run it<pre><code>npm run build</code></pre></li>',
  '<li>See the chart<img src="https://outside.test/li.png" alt="chart"></li></ul><p>end</p>',
].join('');
const listText = 'Release\nRead this first.\nShip the build\nRun it\nend';

describe('long formatted text with pictures', () => {
  // Formatted text with a picture skipped the line limit: a long Google Docs paste outgrew what the server takes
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

  // BlockNote's lossy HTML puts a list item's nested blocks after it: "Put in" and an upload's fallback un-nested them
  it.each([
    ['Google Docs, its pictures as links', docsHtml, docsText],
    ["a list item's nested blocks, kept nested", listHtml, listText],
  ])('puts in from a file of formatted text what an inline paste of it gives: %s', async (_name, html, text) => {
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

  // The excerpt kept whole lines after a header: a first element over about 320 characters left only the header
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

  const block = (content: string, children = '') =>
    `<div class="bn-block-outer" data-node-type="blockOuter"><div class="bn-block" data-node-type="blockContainer">${content}${children && `<div class="bn-block-group" data-node-type="blockGroup">${children}</div>`}</div></div>`;
  const nestedParagraphHtml = `<div class="bn-block-group" data-node-type="blockGroup">${block(
    '<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">parent <u>u</u></p></div>',
    block('<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">child</p></div>') +
      block(`<div class="bn-block-content" data-content-type="image" data-url="${ownAttachmentId}" data-name="own"></div>`),
  )}</div>`;

  // Nested blocks were written as full HTML with the editor's controls and ids. The class holding the text stays.
  // biome-ignore format: one case a line reads as a table
  it.each([
    ["a list item's nested blocks, read back from its lossy HTML", '<h2>Release</h2><p>Read <u>this</u> first.</p><ul><li><p>Ship the build</p><p>a second paragraph</p></li><li>Run it<pre><code>npm run build</code></pre></li></ul><p>end</p>', listText, /data-node-type|data-id=|<button|<svg/, ['heading Release', 'paragraph Read this first.', 'bulletListItem Ship the build', '>paragraph a second paragraph', 'bulletListItem Run it', '>codeBlock npm run build', 'paragraph end']],
    ["a paragraph's nested blocks, which only BlockNote's full HTML keeps", nestedParagraphHtml, 'parent\nchild\nthree\nfour', /data-id=|<button|<svg|class="(?!bn-inline-content")/, ['paragraph parent u', '>paragraph child', '>image']],
  ])("must not write the editor's controls into a file of formatted text: %s", async (_name, html, text, controls, expected) => {
    const editor = await renderEditor();
    await paste(editor, { 'text/html': html, 'text/plain': text });
    await settle();
    const file = await uploadedFile(/\.html$/);
    const putIn = file && blocksForText(editor, { type: 'formatted' }, file.text);
    expect([controls.test(file?.text ?? ''), lines(putIn ?? [])]).toEqual([false, expected]);
  });

  // A `blob:` picture whose read failed left no trace in the file
  it('must not lose a picture of a long paste without a word: one whose bytes cannot be read is listed as not copied in the file', async () => {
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

  // The fallback size was measured on the pasted HTML, not its Markdown: past 200 KB a failed upload left nothing
  it("must not drop a long paste whose upload fails by its pasted HTML's size: its file's content is what goes in", async () => {
    uploadAttachmentFiles.mockRejectedValue(new Error('rejected'));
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
  // The picture went in as an image block that showed nothing and warned at every opening of the document
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['labeled by its alternative text', { 'text/html': '<p>Read this.</p><img src="https://outside.test/a.png" alt="Release chart"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Release chart https://outside.test/a.png', 'paragraph Source']],
    ['without one, by its host', { 'text/html': '<p>Read this.</p><img src="https://outside.test/a.png"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Image from outside.test https://outside.test/a.png', 'paragraph Source']],
    ['its caption on the line after', { 'text/html': '<figure><img src="https://outside.test/w.png" alt="Weekly load"><figcaption>Figure 1</figcaption></figure><p>end</p>' }, ['paragraph Weekly load https://outside.test/w.png', 'paragraph Figure 1', 'paragraph end']],
    ['a video', { 'text/html': '<p>Watch.</p><video src="https://outside.test/v.mp4"></video><p>end</p>' }, ['paragraph Watch.', 'paragraph Video from outside.test https://outside.test/v.mp4', 'paragraph end']],
    ['in Markdown', { 'text/plain': '# Notes\n\n![Diagram](https://outside.test/md.png)\n\nend' }, ['heading Notes', 'paragraph Diagram https://outside.test/md.png', 'paragraph end']],
    ['on this computer, as its name alone', { 'text/html': '<p>Read this.</p><img src="file:///Users/ana/clip.png" alt="clip.png"><p>Source</p>' }, ['paragraph Read this.', 'paragraph Image not copied: clip.png', 'paragraph Source']],
    ['in a table cell', { 'text/html': '<table><tr><td>Load</td><td><img src="https://outside.test/t.png" alt="Weekly load"></td></tr></table><p>end</p>' }, ['blockTable', '|paragraph Load', '|paragraph Weekly load https://outside.test/t.png', 'paragraph end']],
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

// Tiptap's link paste rule turned a host or name inside a line written for media into a link of its own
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
    ['blocks copied in another document', {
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

// A written line's link was set over its whole block: text the next paste joined to that block got the link too
describe('a line written for media and joined by the next paste', () => {
  it('must not link the text a paste joins to a written line', async () => {
    const editor = await renderEditor(40);
    await act(async () => {
      for (const html of ['<p>a</p><img src="https://cdn.example.com/a.png" alt="chart">', '<p>more words</p><p>next</p>'])
        pasteEvent(editor, { 'text/html': html });
    });
    await settle();
    expect(editor.document.map(inline).filter(Boolean)).toEqual(['a', '[chart](https://cdn.example.com/a.png)more words', 'next']);
  });
});

describe('pictures whose bytes the clipboard holds', () => {
  // A notebook's plot went in as a `data:` address: every update held it whole, and the stored description dropped it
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

  it('must not reject a picture of exactly the upload limit by the padding of its address', async () => {
    const { maxFileBytes } = appConfig.uploads;
    appConfig.uploads.maxFileBytes = 299;
    try {
      const taken = pictureTaker(20)({ type: 'image', props: { url: `data:image/png;base64,${png(299)}`, name: '' } });
      expect((await taken?.file)?.size).toBe(299);
    } finally {
      appConfig.uploads.maxFileBytes = maxFileBytes;
    }
  });

  // A picture from the app's own storage became a link with its signature, readable by anyone who reads the document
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

  it('must not upload again a picture this page shows of an attachment: its block identifies that attachment', async () => {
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

  // Where a guard rejected the upload's blocks, the person's blocks were taken for them: they moved and one was lost
  it("must not move the person's blocks where the upload's blocks were rejected: each picture's place says it was not copied", async () => {
    const { Plugin } = await import('prosemirror-state');
    let release: () => void = () => {};
    const picture = new Blob([Buffer.from(png(400), 'base64')], { type: 'image/png' });
    const read = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise((resolve) => (release = () => resolve({ ok: true, blob: async () => picture } as Response))));
    const editor = await renderEditor(40);
    let atLimit = false;
    await act(async () => {
      const view = editor.prosemirrorView;
      // Mimics a document guard near its limit: a change that makes the document larger is rejected
      const bytes = (doc: { toJSON: () => unknown }) => JSON.stringify(doc.toJSON()).length;
      const guard = new Plugin({ filterTransaction: (tr) => !atLimit || !tr.docChanged || bytes(tr.doc) <= bytes(tr.before) });
      view?.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, guard] }));
    });
    const first = `blob:${location.origin}/1b2c3d4e-5f6a-7b8c-9d0e-1f2a3b4c5d64`;
    await paste(editor, {
      'text/html': `<p>a</p><img src="${first}" alt="first"><p>b</p><p>c</p><p>d</p><img src="data:image/png;base64,${png(300)}" alt="second"><p>e</p>`,
    });
    atLimit = true;
    await act(async () => release());
    await settle();
    read.mockRestore();
    expect([documentLines(editor).filter((line) => /^paragraph [a-e]$/.test(line)), editor.document.filter(isMediaBlock).length]).toEqual([
      ['paragraph a', 'paragraph b', 'paragraph c', 'paragraph d', 'paragraph e'],
      0,
    ]);
  });

  // "Copy image" puts the file beside its tag: the file was taken for a picture of formatted content and ignored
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
    expect([uploadAttachmentFiles.mock.calls.length, editor.document[0].type]).toEqual([0, 'blockTable']);
  });
});

describe('the warning for media from other sites', () => {
  // A document saves with the address left out, yet the warning told every editor the save would be rejected
  it("must not say a document's save will be rejected: it says the address is left out", async () => {
    const fragment = new Y.Doc().getXmlFragment('document-store');
    const editor = await renderEditor(40, { provider: {} as never, fragment, user: { name: 'a', color: '#000000' } });
    await act(async () => editor.replaceBlocks(editor.document, [{ type: 'image', props: { url: 'https://outside.test/a.png', name: 'a.png' } }]));
    await act(async () => contentApiRef.current?.commit());

    expect(toaster.warning.mock.calls.flat()).toEqual([i18n.t('error:untrusted_media_url_dropped')]);
  });
});
