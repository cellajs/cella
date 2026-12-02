// @vitest-environment jsdom
import { BlockNoteEditor, docToBlocks } from '@blocknote/core';
import { withCollaboration, yXmlFragmentToBlocks } from '@blocknote/core/yjs';
import { NodeSelection, TextSelection } from 'prosemirror-state';
import { act, createElement, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Attachment } from 'sdk';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { yUndoPluginKey } from 'y-prosemirror';
import { Awareness } from 'y-protocols/awareness';
import { Doc, encodeStateAsUpdate } from 'yjs';
import type { BlockNoteContentApi } from '~/modules/common/blocknote/blocknote-editor';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const uploadAttachmentFiles = vi.fn();
vi.mock('~/modules/attachment/helpers/upload-file', () => ({ uploadAttachmentFiles: (files: File[]) => uploadAttachmentFiles(files) }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { error: vi.fn(), warning: vi.fn() } }));
// jsdom has none, and ProseMirror's own paste of HTML makes one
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
// The paste's scroll measures the caret after layout, which jsdom has none of
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { insertFiles, settledDocument } = await import('~/modules/common/blocknote/custom-file-panel/file-insertion');
const { pasteByKind } = await import('~/modules/common/blocknote/paste-handler');
const { undoSelectionExtension } = await import('~/modules/common/blocknote/undo-selection-extension');
const { headingLevelsExtension } = await import('~/modules/common/blocknote/custom-elements/heading-levels/heading-levels-extension');
const { isMediaBlock } = await import('~/modules/common/blocknote/types');
const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { blocksForPaste, blocksForText, changeWithinLimit, documentState, putInLimits, replaceBlock, requestBytes, withinDocumentLimit } =
  await import('~/modules/common/blocknote/helpers/text-file');
const { watchPageMedia } = await import('~/modules/common/blocknote/tests/page-media');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const organizationId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const rowIds = ['0199a1b2-c3d4-7e5f-8a6b-000000000001', '0199a1b2-c3d4-7e5f-8a6b-000000000002'];
const files = [new File(['first line'], 'notes.txt', { type: 'text/plain' }), new File(['\u0000'], 'data.bin', { type: 'application/octet-stream' })];

const rowOf = (id: string, file: File) =>
  ({
    id,
    filename: file.name,
    contentType: file.type,
    size: file.size,
    keys: { original: `${organizationId}/user/${file.name}` },
    publicBucket: false,
  }) as Attachment;

const createEditor = () => BlockNoteEditor.create({ schema: customSchema, _headless: true });
const mediaProps = (editor: ReturnType<typeof createEditor>) => editor.document.filter(isMediaBlock).map(({ props }) => props);

const media = { organizationId, tenantId: 'tenant-1', upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() } };

/** A mounted editor whose pasted content past `maxLines` lines becomes a file; it keeps the heading levels a card offers. */
const createPastingEditor = (maxLines = 2) => {
  const editor = BlockNoteEditor.create({
    schema: customSchema,
    pasteHandler: (context) => pasteByKind(context, media, maxLines),
    extensions: [headingLevelsExtension({ levels: [1, 2, 3] })],
  });
  editor.mount(document.body.appendChild(document.createElement('div')));
  return editor;
};

type CustomBlocks = ReturnType<typeof createPastingEditor>['document'];

/** What "Put in" does with a text file's content once it is read (`media-actions.tsx`); false where it is refused. */
const putIn = (editor: ReturnType<typeof createPastingEditor>, id: string, format: Parameters<typeof blocksForText>[1], text: string) => {
  const blocks = blocksForText(editor, format, text);
  return !!blocks && changeWithinLimit(editor, [replaceBlock(id, blocks)]);
};

/** An upload that waits until the test refuses it. */
const heldUploads = () => {
  const refusals: (() => void)[] = [];
  uploadAttachmentFiles.mockImplementation(() => new Promise((_, reject) => refusals.push(() => reject(new Error('refused')))));
  return refusals;
};

/** A first row of `width` cells, then `rows` rows of one: 1 KB of HTML that the editor fills to `rows + 1` times `width` cells. */
const raggedTable = (width: number, rows: number) => {
  const html = `<table><tr>${Array.from({ length: width }, (_, cell) => `<td>h${cell}</td>`).join('')}</tr>${Array.from({ length: rows }, (_, row) => `<tr><td>r${row}</td></tr>`).join('')}</table>`;
  const text = [Array.from({ length: width }, (_, cell) => `h${cell}`).join('\t'), ...Array.from({ length: rows }, (_, row) => `r${row}`)].join('\n');
  return { html, text };
};

const tableCells = (blocks: { type: string; content?: unknown }[]) =>
  blocks.flatMap((block) => (block.type === 'table' ? (block.content as { rows: { cells: unknown[] }[] }).rows.map((row) => row.cells.length) : []));

const texts = (blocks: { content?: unknown; children: unknown[] }[]): string[] =>
  blocks.flatMap((block) => [
    Array.isArray(block.content) ? block.content.map((part) => ('text' in part ? part.text : '')).join('') : '',
    ...texts(block.children as never),
  ]);

const paste = (editor: ReturnType<typeof createPastingEditor>, text: string, html?: string) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const data: Record<string, string> = { 'text/plain': text, ...(html && { 'text/html': html }) };
  Object.defineProperty(event, 'clipboardData', { value: { types: Object.keys(data), getData: (type: string) => data[type] ?? '' } });
  editor.prosemirrorView?.dom.dispatchEvent(event);
};

const code = ['export const a: number = 1;', 'export const b: number = 2;', 'export const c: number = 3;'].join('\n');

describe('insertFiles', () => {
  // A block body: `mockReset()` returns the mock, which a hook would run as its cleanup.
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
  });

  it('must not name an attachment in a block before its row exists', async () => {
    const editor = createEditor();
    uploadAttachmentFiles.mockResolvedValue(files.map((file, index) => rowOf(rowIds[index], file)));
    let rowsExist = () => {};
    const persist = vi.fn(() => new Promise<void>((resolve) => (rowsExist = resolve)));

    const inserted = insertFiles(editor, files, { organizationId, tenantId: 'tenant-1', upload: { mediaMode: 'private-attachment', persist } });

    // Each file is in the document at once, by name.
    expect(mediaProps(editor).map(({ name }) => name)).toEqual(['notes.txt', 'data.bin']);
    await vi.waitFor(() => expect(persist).toHaveBeenCalled());
    expect(mediaProps(editor).map(({ attachmentId, url }) => attachmentId || url)).toEqual(['', '']);

    rowsExist();
    await inserted;
    expect(mediaProps(editor).map(({ attachmentId, url }) => [attachmentId, url])).toEqual(rowIds.map((id) => [id, id]));
    expect(mediaProps(editor)[0].excerpt).toBe('first line');
  });

  it('takes its blocks out again when the upload fails', async () => {
    const editor = createEditor();
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const persist = vi.fn();

    await insertFiles(editor, files, { organizationId, tenantId: 'tenant-1', upload: { mediaMode: 'private-attachment', persist } });

    expect(mediaProps(editor)).toEqual([]);
    expect(persist).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('must not drop pasted text when its upload fails: it goes in as the blocks a short paste makes', async () => {
    const editor = createPastingEditor();
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    paste(editor, code);
    expect(mediaProps(editor).map(({ name }) => name)).toEqual(['a.ts']);
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));

    expect(editor.document.filter((block) => block.type === 'codeBlock').map(({ props, content }) => [props.language, content])).toEqual([
      ['typescript', [{ type: 'text', text: code, styles: {} }]],
    ]);
    logged.mockRestore();
  });

  // A 200 KB Markdown paste came back as 3,560 blocks, which the form refused to create and a card refused to save
  it('must not put a failed paste in past what "Put in" takes, nor parse it', async () => {
    const editor = createPastingEditor();
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const parse = vi.spyOn(editor, 'tryParseMarkdownToBlocks');

    paste(editor, `# Notes\n\n${'- item **bold** and `code`\n'.repeat(8000)}`);
    expect(mediaProps(editor).map(({ name, size }) => [name, size > putInLimits.bytes])).toEqual([['Notes.md', true]]);
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));

    expect(editor.document.map(({ type }) => type)).toEqual(['paragraph']);
    expect(parse).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('must not read formatted text as the Markdown its plain text resembles', () => {
    const editor = createPastingEditor(40);
    paste(editor, 'Notes\nline 0\nand 2*3*4\n- not a list', '<h2>Notes</h2><ul><li>line 0<br>and 2*3*4</li></ul><p>- not a list</p>');

    expect(
      editor.document.map(({ type, content }) => [
        type,
        Array.isArray(content) ? content.map((part) => ('text' in part ? part.text : '')).join('') : '',
      ]),
    ).toEqual([
      ['heading', 'Notes'],
      ['bulletListItem', 'line 0\nand 2*3*4'],
      ['paragraph', '- not a list'],
    ]);
  });

  it('must not leave a block without its file on undo after an upload: one undo takes the pasted file out', async () => {
    const editor = createPastingEditor();
    uploadAttachmentFiles.mockImplementation(async ([file]: File[]) => [rowOf(rowIds[0], file)]);

    paste(editor, code);
    await vi.waitFor(() => expect(mediaProps(editor).map(({ attachmentId }) => attachmentId)).toEqual([rowIds[0]]));

    editor.undo();
    expect(mediaProps(editor)).toEqual([]);
    editor.redo();
    expect(mediaProps(editor).map(({ name, attachmentId }) => [name, attachmentId])).toEqual([['a.ts', rowIds[0]]]);
  });

  // In a card the Yjs undo restores the selection it finds: one on a file block that the undo or redo removes threw in
  // y-prosemirror, and the stored document then differed from the screen.
  it('must not throw on undo or redo around a pasted file in a collaborative editor', async () => {
    const doc = new Doc();
    const editor = BlockNoteEditor.create(
      withCollaboration({
        schema: customSchema,
        pasteHandler: (context) => pasteByKind(context, media, 2),
        extensions: [undoSelectionExtension()],
        collaboration: { provider: { awareness: new Awareness(doc) }, fragment: doc.getXmlFragment('document'), user: { name: 'a', color: '#000' } },
      }),
    );
    editor.mount(document.body.appendChild(document.createElement('div')));
    uploadAttachmentFiles.mockImplementation(async ([file]: File[]) => [rowOf(rowIds[0], file)]);
    const types = () => editor.document.map(({ type }) => type);
    const press = (shiftKey: boolean) =>
      editor.prosemirrorView?.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));

    editor.replaceBlocks(editor.document, [
      { type: 'paragraph', content: 'intro' },
      { type: 'paragraph', content: 'typed text' },
    ]);
    editor.setTextCursorPosition(editor.document[1], 'end');
    // Past the Yjs undo's capture window, so the paste is a step of its own
    await new Promise((resolve) => setTimeout(resolve, 600));
    paste(editor, code);
    await vi.waitFor(() => expect(mediaProps(editor).map(({ attachmentId }) => attachmentId)).toEqual([rowIds[0]]));

    press(false);
    expect(types()).toEqual(['paragraph', 'paragraph']);
    press(true);
    expect(mediaProps(editor).map(({ attachmentId }) => attachmentId)).toEqual([rowIds[0]]);

    // A click on the file selects the block itself
    editor.transact((tr) => {
      tr.doc.descendants((node, pos) => {
        if (node.type.name === 'file') tr.setSelection(NodeSelection.create(tr.doc, pos));
        return !(tr.selection instanceof NodeSelection);
      });
    });
    press(false);
    expect(types()).toEqual(['paragraph', 'paragraph']);
    press(true);
    expect(mediaProps(editor).map(({ attachmentId }) => attachmentId)).toEqual([rowIds[0]]);

    // Put in: the press on its button selects the file block, then the block is replaced
    await new Promise((resolve) => setTimeout(resolve, 600));
    const selectFile = () =>
      editor.transact((tr) => {
        tr.doc.descendants((node, pos) => {
          if (node.type.name === 'file') tr.setSelection(NodeSelection.create(tr.doc, pos));
          return !(tr.selection instanceof NodeSelection);
        });
      });
    selectFile();
    const fileBlock = editor.document.find(({ type }) => type === 'file');
    if (fileBlock) editor.replaceBlocks([fileBlock.id], [{ type: 'codeBlock', props: { language: 'typescript' }, content: code }]);
    const blocks = () => types().filter((type) => type !== 'paragraph');
    expect(blocks()).toEqual(['codeBlock']);
    press(false);
    expect(blocks()).toEqual(['file']);
    press(true);
    expect(blocks()).toEqual(['codeBlock']);
  });
});

// 42 KB of Markdown in italic words made a description of 1,050,597 characters, refused by the server without a sign
describe('what a failed or waiting upload puts in', () => {
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const csv = Array.from({ length: 100 }, (_, row) => Array.from({ length: 10 }, (_, column) => `r${row}c${column}`).join(',')).join('\n');
  const styledList = (letter: string, items: number) => Array.from({ length: items }, () => `- ${`*${letter}* `.repeat(20).trimEnd()}`).join('\n');

  /** An editor whose document is a paragraph of `padding` characters, then the empty line the caret is in. */
  const paddedEditor = (padding: number) => {
    const editor = createPastingEditor();
    editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'x'.repeat(padding) }, { type: 'paragraph' }]);
    editor.setTextCursorPosition(editor.document[1], 'start');
    return editor;
  };

  const inserts = {
    csv: (editor: ReturnType<typeof createPastingEditor>) =>
      void insertFiles(editor, [new File([csv], 'Pasted table.csv', { type: 'text/csv' })], media, {
        fallback: () => blocksForText(editor, { type: 'table' }, csv),
      }),
    styled: (editor: ReturnType<typeof createPastingEditor>) => paste(editor, styledList('a', 100)),
    code: (editor: ReturnType<typeof createPastingEditor>) => paste(editor, code),
  };

  const afterFailure = async (kind: keyof typeof inserts, padding: number) => {
    const editor = paddedEditor(padding);
    inserts[kind](editor);
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));
    return { bytes: requestBytes(editor.document), wentIn: editor.document.length > 2 };
  };

  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a CSV table of 1,000 cells, which parses into strings', 'csv', 0, true],
    ['the same table, a byte past the limit', 'csv', 1, false],
    ['8 KB of Markdown list items in italic words', 'styled', 0, true],
    ['the same list, a byte past the limit', 'styled', 1, false],
    ['three lines of code, into a document that holds all of the limit but them', 'code', 1, false],
  ] as [string, keyof typeof inserts, number, boolean][])('%s', async (_name, kind, past, fits) => {
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    // What the document weighs with the result in, measured by putting it in
    const alone = await afterFailure(kind, 1);
    expect(alone.wentIn).toBe(true);

    const result = await afterFailure(kind, 1 + putInLimits.documentBytes - alone.bytes + past);
    expect(result).toEqual(fits ? { bytes: putInLimits.documentBytes, wentIn: true } : expect.objectContaining({ wentIn: false }));
  });

  it('must not hold two waiting fallbacks that pass the limit together: the first in the document goes in', () => {
    uploadAttachmentFiles.mockImplementation(() => new Promise(() => {}));
    const editor = paddedEditor(1);
    paste(editor, styledList('a', 230));
    editor.setTextCursorPosition(editor.document[0], 'end');
    paste(editor, styledList('b', 230));
    expect(mediaProps(editor).map(({ name }) => name.endsWith('.md'))).toEqual([true, true]);

    const stored = settledDocument(editor);
    const letters = new Set(
      stored.flatMap(({ content }) => (Array.isArray(content) ? content.map((part) => ('text' in part ? part.text.trim() : '')) : [])),
    );
    expect([stored.some(isMediaBlock), [...letters].filter(Boolean)]).toEqual([false, ['x', 'b']]);
    expect(requestBytes(stored)).toBeLessThanOrEqual(putInLimits.documentBytes);
  });

  it('must not parse a pasted table whose HTML passes the byte limit, though its CSV does not', async () => {
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    const editor = createPastingEditor();
    const parse = vi.spyOn(editor, 'tryParseHTMLToBlocks');
    const rows = Array.from({ length: 3 }, () => ['a'.repeat(8000), 'b'.repeat(8000)]);
    const html = `<table>${rows.map((cells) => `<tr>${cells.map((text) => `<td>${[...text].map((letter) => `<em>${letter}</em>`).join('')}</td>`).join('')}</tr>`).join('')}</table>`;

    paste(editor, rows.map((cells) => cells.join('\t')).join('\n'), html);
    expect([html.length > putInLimits.bytes, mediaProps(editor).map(({ name, size }) => [name.endsWith('.csv'), size < putInLimits.bytes])]).toEqual([
      true,
      [[true, true]],
    ]);
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));

    expect(editor.document.map(({ type }) => type)).toEqual(['paragraph']);
    expect(parse).not.toHaveBeenCalled();
  });

  // A pasted table whose first row spans -1 columns makes BlockNote's parse throw: its failed upload kept the file block
  // without a file and rejected unhandled, and the form's stored document threw on every change
  it.each(['-1', '2.5'])('must not keep a block nor throw where the pasted table cannot be parsed as written: a column span of %s', async (span) => {
    const editor = paddedEditor(1);
    const refusals = heldUploads();
    const rows = Array.from({ length: 6 }, (_, row) => `<tr><td>r${row}</td><td>x</td></tr>`).join('');
    paste(editor, 'a\tb\nr0\tx\nr1\tx', `<table><tr><td colspan="${span}">a</td><td>b</td></tr>${rows}</table>`);
    expect(mediaProps(editor).map(({ name }) => name.endsWith('.csv'))).toEqual([true]);
    expect(settledDocument(editor).map(({ type }) => type)).toEqual(['paragraph', 'table', 'paragraph']);

    for (const refuse of refusals) refuse();
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));
    expect(editor.document.map(({ type }) => type)).toEqual(['paragraph', 'table', 'paragraph']);
  });

  // 2 KB of HTML table that the editor filled to 6,401 cells made a description of 1,062,459 request bytes, and 3 KB a
  // Yjs update past what the relay takes: a card then refused every later edit
  it('must not put in a table past the limit as the editor fills it, though its cells as pasted pass', async () => {
    const { html, text } = raggedTable(30, 30);
    const editor = paddedEditor(800_000);
    const refusals = heldUploads();
    paste(editor, text, html);

    expect(tableCells(settledDocument(editor))).toEqual([]);
    for (const refuse of refusals) refuse();
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));
    expect([tableCells(editor.document), requestBytes(editor.document) <= putInLimits.documentBytes]).toEqual([[], true]);

    // The same table as raw HTML in a Markdown file is past the document limit once filled, one of 80 by 81 past the cell limit
    editor.replaceBlocks(editor.document, [
      { type: 'paragraph', content: 'x'.repeat(800_000) },
      { type: 'file', props: { name: 'Report.md', url: 'id' } },
    ]);
    const file = editor.document[1].id;
    expect([putIn(editor, file, { type: 'markdown' }, `# Report\n\n${html}\n`), editor.getBlock(file)?.type]).toEqual([false, 'file']);
    const wide = raggedTable(80, 80).html;
    expect([putIn(editor, file, { type: 'markdown' }, `# Report\n\n${wide}\n`), editor.getBlock(file)?.type]).toEqual([false, 'file']);
  });

  // The rule measures the document the editor holds once its own plugins have run: a short row filled, a word linked, a
  // heading moved to a level the editor offers. What it stores must be what was measured.
  const table = raggedTable(30, 30);
  const url = `https://example.org/${'a'.repeat(2000)}\nsecond line\nthird line`;
  const notes = '# Notes\n\n#### Deep\n\n- one\n- **two**\n\nend';
  const cellCount = (blocks: CustomBlocks) => tableCells(blocks).reduce((sum, cells) => sum + cells, 0);
  const links = (blocks: CustomBlocks) => JSON.stringify(blocks).match(/"type":"link"/g)?.length ?? 0;
  const levels = (blocks: CustomBlocks) => blocks.flatMap((block) => (block.type === 'heading' ? [block.props.level] : []));

  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a table with short rows', { text: table.text, html: table.html }, { type: 'markdown', text: `# Report\n\n${table.html}\n` }, cellCount, 930],
    ['a first line that is a URL', { text: url }, { type: 'text', text: url }, links, 1],
    ['notes with a heading past the levels offered', { text: notes }, { type: 'markdown', text: notes }, levels, [1, 3]],
  ] as [string, { text: string; html?: string }, { type: 'markdown' | 'text'; text: string }, (blocks: CustomBlocks) => unknown, unknown][])(
    'must store what was measured: %s',
    async (_name, pasted, file, made, expected) => {
      const editor = paddedEditor(1);
      const refusals = heldUploads();
      paste(editor, pasted.text, pasted.html);
      const draft = settledDocument(editor);

      for (const refuse of refusals) refuse();
      await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));
      expect(made(editor.document)).toEqual(expected);
      expect([editor.document, requestBytes(editor.document)]).toEqual([draft, requestBytes(draft)]);

      // "Put in" of the same content as a text file
      editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'x' }, { type: 'file', props: { name: 'f', url: 'id' } }]);
      const id = editor.document[1].id;
      const blocks = blocksForText(editor, { type: file.type }, file.text) ?? [];
      const measured = withinDocumentLimit(documentState(editor), [replaceBlock(id, blocks)]);
      expect(changeWithinLimit(editor, [replaceBlock(id, blocks)])).toBe(true);
      expect(made(editor.document)).toEqual(expected);
      expect(editor.document).toEqual(measured && docToBlocks(measured.doc));
    },
  );

  // A measure that reached the Yjs document would send what the relay refuses, the very edit the limit keeps out
  it('must not touch a collaborative document where Put in is refused: no Yjs update, undo step or view update', () => {
    const doc = new Doc();
    const editor = BlockNoteEditor.create(
      withCollaboration({
        schema: customSchema,
        collaboration: { provider: { awareness: new Awareness(doc) }, fragment: doc.getXmlFragment('document'), user: { name: 'a', color: '#000' } },
      }),
    );
    editor.mount(document.body.appendChild(document.createElement('div')));
    editor.replaceBlocks(editor.document, [
      { type: 'paragraph', content: 'x'.repeat(800_000) },
      { type: 'file', props: { name: 'f.txt', url: 'id' } },
    ]);
    const undoManager = yUndoPluginKey.getState(editor.prosemirrorState)?.undoManager;
    const before = { state: editor.prosemirrorState, doc: encodeStateAsUpdate(doc), undo: [...(undoManager?.undoStack ?? [])] };
    const updates = vi.fn();
    doc.on('update', updates);
    const updateState = vi.spyOn(editor.prosemirrorView as NonNullable<typeof editor.prosemirrorView>, 'updateState');

    // 860 KB as it reads, 920 KB once the editor makes the URL a link
    const file = editor.document[1].id;
    expect(putIn(editor, file, { type: 'text' }, `https://example.org/${'a'.repeat(60_000)}\nsecond line\nthird line`)).toBe(false);
    expect({
      updates: updates.mock.calls.length,
      updateState: updateState.mock.calls.length,
      state: editor.prosemirrorState,
      undo: undoManager?.undoStack,
    }).toEqual({
      updates: 0,
      updateState: 0,
      state: before.state,
      undo: before.undo,
    });
    expect(encodeStateAsUpdate(doc)).toEqual(before.doc);
  });

  type Block = Parameters<typeof replaceBlock>[1][number];
  const nestedIn = (levels: number, leaf: Block): Block =>
    levels === 1 ? leaf : { type: 'paragraph', content: 'a', children: [nestedIn(levels - 1, leaf)] };
  const levelsOf = (blocks: CustomBlocks): number => blocks.reduce((max, block) => Math.max(max, 1 + levelsOf(block.children)), 0);

  // The server counts brackets, never blocks: a table cell's text lies deeper in the JSON than a paragraph's
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a paragraph 62 blocks deep', { type: 'paragraph', content: 'a' }, 62, true],
    ['a paragraph 63 blocks deep', { type: 'paragraph', content: 'a' }, 63, false],
    ['a table 60 blocks deep', { type: 'table', content: { type: 'tableContent', rows: [{ cells: ['a'] }] } }, 60, true],
    ['a table 61 blocks deep', { type: 'table', content: { type: 'tableContent', rows: [{ cells: ['a'] }] } }, 61, false],
  ] as [string, Block, number, boolean][])('must not put in what the server refuses as nested too deep: %s', (_name, leaf, levels, fits) => {
    const editor = createEditor();
    expect(!!withinDocumentLimit(documentState(editor), [replaceBlock(editor.document[0].id, [nestedIn(levels, leaf)])])).toBe(fits);
  });

  // A failed upload of a 630 B HTML list nested 70 deep went in, and the server refused that card's every later edit
  it.each([
    [62, 62],
    [63, 1],
  ])('must not put in a failed paste the server refuses as nested too deep: an HTML list %i deep', async (levels, left) => {
    const editor = paddedEditor(1);
    const refusals = heldUploads();
    paste(editor, Array.from({ length: levels }, () => 'a').join('\n'), '<ul><li>a'.repeat(levels));
    expect(mediaProps(editor).map(({ name }) => name.endsWith('.md'))).toEqual([true]);
    const draft = settledDocument(editor);

    for (const refuse of refusals) refuse();
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));
    expect([levelsOf(editor.document), editor.document]).toEqual([left, draft]);
  });

  // HTML copied from a card's own blocks names their ids: pasted back as a file whose upload failed, it left 70 blocks
  // sharing an id with another, in the editor and in the stored description
  it('must not give a failed paste the ids of blocks already in the document', async () => {
    uploadAttachmentFiles.mockRejectedValue(new Error('refused'));
    const editor = createPastingEditor();
    const lines = Array.from({ length: 5 }, (_, line) => `line ${line}`);
    editor.replaceBlocks(editor.document, [...lines.map((content) => ({ type: 'paragraph' as const, content })), { type: 'paragraph' }]);
    const html = editor.blocksToFullHTML(editor.document.slice(0, -1));
    editor.setTextCursorPosition(editor.document[lines.length], 'start');
    paste(editor, lines.join('\n'), html);
    expect(mediaProps(editor).map(({ name }) => name.endsWith('.md'))).toEqual([true]);
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));

    const ids = (blocks: CustomBlocks): string[] => blocks.flatMap((block) => [block.id, ...ids(block.children)]);
    expect([
      texts(editor.document).filter((text) => text === 'line 0').length,
      ids(editor.document).length - new Set(ids(editor.document)).size,
    ]).toEqual([2, 0]);
  });
});

describe('a paste in the mounted editor', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  /** The app's editor, pasted content past `maxLines` lines becoming a file. */
  const renderEditor = async (collaboration?: Parameters<typeof BlockNote>[0]['collaboration'], maxLines = 2, defaultValue?: string) => {
    await act(async () =>
      root.render(createElement(BlockNote, { id: 'doc', updateData: () => {}, media, pastedTextMaxLines: maxLines, collaboration, defaultValue })),
    );
    type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: ReturnType<typeof createPastingEditor> } } } };
    const editor = container.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as ReturnType<typeof createPastingEditor>;
    await act(async () => editor.setTextCursorPosition(editor.document[editor.document.length - 1], 'end'));
    return editor;
  };

  // BlockNote's exports make a pasted image in the page, which fetches it: the image's host learned of the paste
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['formatted text past the line limit, a file', 2, 'Notes\nline 0\nline 1', '<h2>Notes</h2><p><img src="https://outside.test/a.png"></p><p>line 0</p><p>line 1</p>', 1, ['file', 'paragraph']],
    ['Markdown within it, inline', 40, '# Notes\n\n![x](https://outside.test/a.png)\n\nline 0', undefined, 0, ['heading', 'paragraph', 'paragraph']],
  ] as [string, number, string, string | undefined, number, string[]][])('must not export pasted media into the page: %s', async (_name, maxLines, text, html, uploads, types) => {
    const editor = await renderEditor(undefined, maxLines);
    const fetched = watchPageMedia(/outside\.test/);
    fetched.length = 0;
    heldUploads();
    await act(async () => paste(editor, text, html));

    expect([uploadAttachmentFiles.mock.calls.length, fetched, editor.document.map(({ type }) => type)]).toEqual([uploads, [], types]);
    await act(async () => root.unmount());
  });

  // Pasted as Markdown's HTML, ProseMirror's own parse kept no block after a list item holding a second block, made each
  // line break an empty line, moved that block out of its item and nested one item of a flat checklist under the other.
  // Tiptap's paste rules then read the parsed text as Markdown again: stars became italics, a link took the next line's break
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a list item with a wrapped line', '# Notes\n\n- Decided to ship the beta\n  next week, pending QA.\n- Ana owns the release notes.\n\nNext: retro on Friday.'],
    ['a list item with a second paragraph', '# Notes\n\n- a\n\n  second paragraph\n- b\n\nend'],
    ['a list item holding a quote', '# Notes\n\n- a\n\n  > quoted\n- b\n\nend'],
    ['a list item holding a code block', '# Notes\n\n- a\n\n  ```\n  code\n  ```\n- b\n\nend'],
    ['a hard break', '# Notes\n\nline one  \nline two'],
    ['a fence naming its language by alias', '# Notes\n\n```ts\nconst a = 1;\n```'],
    ['a flat checklist', '- [ ] a\n- [x] b'],
    ['spaced stars', 'Total: 2 * 3 * 4 items\n\n- one\n- two'],
    ['an escaped mark', 'Use \\*literal\\* stars\n\n- one\n- two'],
    ['a link followed by a hard break', 'See https://x.test/a  \nnext line\n\n- one\n- two'],
  ].flatMap(([name, markdown]) => [[`${name}, after an image`, `![x](https://outside.test/a.png)\n\n${markdown}`], [name, markdown]]))('must not lose or reshape a short Markdown paste: %s', async (_name, text) => {
    const editor = await renderEditor(undefined, 40);
    const exports = [vi.spyOn(editor, 'blocksToMarkdownLossy'), vi.spyOn(editor, 'blocksToHTMLLossy'), vi.spyOn(editor, 'blocksToFullHTML')];
    await act(async () => paste(editor, text));

    type Tree = { id?: string; children?: Tree[] };
    const withoutIds = (blocks: Tree[]): unknown[] => blocks.map(({ id: _id, children, ...block }) => ({ ...block, children: withoutIds(children ?? []) }));
    expect([withoutIds(editor.document), exports.map(({ mock }) => mock.calls.length)]).toEqual([
      withoutIds(blocksForPaste(editor, { type: 'markdown', text }, media)),
      [0, 0, 0],
    ]);
    await act(async () => root.unmount());
  });

  // BlockNote's own paste of plain text ran Tiptap's mark paste rules, looser than Markdown: `x = a * b * c` lost both stars
  // and made b italic. The link paste rule stays: a pasted address still becomes a link
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['spaced stars stay as typed', 'x = a * b * c', [{ type: 'text', text: 'x = a * b * c', styles: {} }]],
    ['a URL still becomes a link', 'see https://x.test/page here', [{ type: 'text', text: 'see ', styles: {} }, { type: 'link', href: 'https://x.test/page', content: [{ type: 'text', text: 'https://x.test/page', styles: {} }] }, { type: 'text', text: ' here', styles: {} }]],
  ])('must not let paste rules rewrite pasted plain text: %s', async (_name, text, content) => {
    const editor = await renderEditor(undefined, 40);
    await act(async () => paste(editor, text));
    expect(editor.document[0].content).toEqual(content);
    await act(async () => root.unmount());
  });

  // A Markdown table pasted over a selection from a paragraph into a table's cell filled that table's cells from the cell
  // and left the selection in place: prosemirror-tables reads only the selection's head
  it("must not fill a table's cells from a Markdown table pasted over a selection that starts outside it", async () => {
    const table = { type: 'table', content: { type: 'tableContent', headerRows: 1, rows: [{ cells: ['H1', 'H2'] }, { cells: ['c1', 'c2'] }] } };
    const editor = await renderEditor(undefined, 40, JSON.stringify([{ type: 'paragraph', content: 'Hello world' }, table]));
    const view = editor.prosemirrorView;
    const at = (text: string, offset: number) => {
      let pos = -1;
      view?.state.doc.descendants((node, start) => {
        if (node.text === text) pos = start + offset;
      });
      return pos;
    };
    await act(async () => view?.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at('Hello world', 5), at('c2', 1)))));
    await act(async () => paste(editor, '| h1 | h2 |\n|---|---|\n| a | b |'));

    const cellTexts = (content: unknown) =>
      (content as { rows: { cells: { content: { text?: string }[] }[] }[] }).rows.map((row) =>
        row.cells.map((cell) => cell.content.map((part) => part.text).join('')),
      );
    expect(editor.document.map((block) => (block.type === 'table' ? cellTexts(block.content) : texts([block]).join('')))).toEqual([
      'Hello',
      [
        ['h1', 'h2'],
        ['a', 'b'],
      ],
      [['2']],
    ]);
    await act(async () => root.unmount());
  });

  // A card closed or left while its paste uploaded kept a block without a file, and the pasted text was gone. A block React
  // draws, made in React's commit, would render through flushSync, which React refuses there.
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['code', code, 'a.ts', ['codeBlock', 'paragraph']],
    ['Markdown holding an image, a block React draws', `# Notes\n\n![x](${rowIds[0]})\n\nend`, 'Notes.md', ['heading', 'image', 'paragraph', 'paragraph']],
  ])('must not lose a waiting paste when its collaborative editor goes: %s stays in the document', async (_name, text, name, types) => {
    const fragment = new Doc().getXmlFragment('document-store');
    const editor = await renderEditor({ provider: {} as never, fragment, user: { name: 'a', color: '#000000' } });
    const refusals = heldUploads();
    await act(async () => paste(editor, text));
    expect(mediaProps(editor).map((props) => props.name)).toEqual([name]);

    await act(async () => root.unmount());
    const stored = () => yXmlFragmentToBlocks(editor, fragment).map(({ type }) => type);
    expect(stored()).toEqual(types);
    for (const refuse of refusals) refuse();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([stored(), vi.mocked(console.error).mock.calls.flat().filter((arg) => String(arg).includes('flushSync'))]).toEqual([types, []]);
  });
});

describe('what a file block put in or taken out keeps', () => {
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const typed = 'typed under the file';
  const tops = (blocks: CustomBlocks) => blocks.map(({ type, children }) => `${type}${children.length ? `+${children.length}` : ''}`);

  it('must not drop text nested under a waiting paste, nor throw on a paste nested in it', async () => {
    const editor = createPastingEditor();
    editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'intro' }, { type: 'paragraph' }]);
    editor.setTextCursorPosition(editor.document[1], 'start');
    const refusals = heldUploads();
    paste(editor, code);
    editor.nestBlock();
    editor.insertInlineContent(typed);
    expect(texts(settledDocument(editor))).toContain(typed);

    editor.insertBlocks([{ type: 'paragraph' }], editor.document[1].children[0], 'after');
    editor.setTextCursorPosition(editor.document[1].children[1], 'start');
    paste(editor, code.replaceAll('const', 'let'));
    expect(tops(editor.document)).toEqual(['paragraph', 'file+3']);
    const draft = settledDocument(editor);
    expect(tops(draft)).toEqual(['paragraph', 'codeBlock', 'paragraph', 'codeBlock', 'paragraph']);

    // Past the history's grouping of steps by their time: the failure is a step of its own
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 600 });
    onTestFinished(() => void vi.useRealTimers());
    for (const refuse of refusals.reverse()) refuse();
    await vi.waitFor(() => expect(JSON.stringify(editor.document)).not.toContain('"url":""'));
    expect(editor.document).toEqual(draft);
    expect(texts(editor.document).filter((text) => text === typed || text.includes('export'))).toEqual([
      code,
      typed,
      code.replaceAll('const', 'let'),
    ]);

    editor.undo();
    expect(texts(editor.document).filter((text) => text === typed)).toEqual([typed]);
  });

  it('must not drop text nested under a waiting file when its upload fails and it is taken out', async () => {
    const editor = createPastingEditor();
    editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'intro' }]);
    const refusals = heldUploads();
    void insertFiles(editor, [files[1]], media, { at: { blockId: editor.document[0].id, placement: 'after' } });
    const file = editor.document[1];
    editor.updateBlock(file, { children: [{ type: 'paragraph', content: typed }] });
    expect(tops(settledDocument(editor))).toEqual(['paragraph', 'paragraph']);

    for (const refuse of refusals) refuse();
    await vi.waitFor(() => expect(mediaProps(editor)).toEqual([]));
    expect([tops(editor.document), texts(editor.document)]).toEqual([
      ['paragraph', 'paragraph'],
      ['intro', typed],
    ]);
  });

  it('must not drop text nested under a file put in: it follows the content, and one undo brings the file back', () => {
    const editor = BlockNoteEditor.create({
      schema: customSchema,
      initialContent: [
        { type: 'paragraph', content: 'intro' },
        { type: 'file', props: { name: 'a.ts', url: 'id' }, children: [{ type: 'paragraph', content: typed }] },
      ],
    });
    editor.mount(document.body.appendChild(document.createElement('div')));
    const file = editor.document[1];
    expect(putIn(editor, file.id, { type: 'code', language: 'typescript' }, code)).toBe(true);
    expect([tops(editor.document), texts(editor.document)]).toEqual([
      ['paragraph', 'codeBlock', 'paragraph'],
      ['intro', code, typed],
    ]);

    editor.undo();
    expect(editor.document[1]).toEqual(file);
  });
});

describe('the line limit of a pasted table', () => {
  it('must count the rows a pasted table lists, though merged cells leave fewer that a cell starts in: past 40 it becomes a file', async () => {
    uploadAttachmentFiles.mockReset();
    uploadAttachmentFiles.mockImplementation(() => new Promise(() => {}));
    const editor = BlockNoteEditor.create({ schema: customSchema, pasteHandler: (context) => pasteByKind(context, media, 40) });
    editor.mount(document.body.appendChild(document.createElement('div')));
    onTestFinished(() => editor.unmount());
    const pairs = Array.from({ length: 21 }, (_, i) => `<tr><td rowspan="2">a${i}</td><td rowspan="2">b${i}</td></tr><tr></tr>`).join('');
    paste(editor, 'a\tb', `<table>${pairs}</table>`);
    expect(editor.document.filter(isMediaBlock).map((block) => block.type)).toEqual(['file']);
  });
});

describe("the form's document while a paste waits for its upload", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
    uploadAttachmentFiles.mockImplementation(() => new Promise(() => {}));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    onTestFinished(async () => {
      await act(async () => root.unmount());
      container.remove();
    });
  });

  /** The app's editor bound to a form field as the new-task form binds it: an emptied document gives the field's blank value. */
  const renderFormEditor = async (writes: string[]) => {
    const { blocknoteHasContent } = await import('~/modules/common/blocknote/helpers/blocknote-has-content');
    const form = { value: '', cancel: () => {} };
    function Field() {
      const [value, setValue] = useState('');
      const [editorKey, setEditorKey] = useState(0);
      const contentApi = useRef<BlockNoteContentApi>(null);
      const write = (strBlocks: string) => {
        writes.push(strBlocks);
        form.value = blocknoteHasContent(strBlocks) ? strBlocks : '';
        setValue(form.value);
      };
      // As the new-task form's Cancel
      form.cancel = () => {
        contentApi.current?.discardPendingWrite();
        form.value = '';
        setValue('');
        setEditorKey((count) => count + 1);
      };
      return createElement(BlockNote, {
        key: editorKey,
        id: 'doc',
        commitOnEveryChange: true,
        defaultValue: value,
        updateData: write,
        media,
        pastedTextMaxLines: 2,
        trailingBlock: false,
        contentApiRef: contentApi,
      });
    }
    await act(async () => root.render(createElement(Field)));
    type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: ReturnType<typeof createPastingEditor> } } } };
    const editorOf = () =>
      container.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as ReturnType<typeof createPastingEditor>;
    const editor = editorOf();
    await act(async () => editor.setTextCursorPosition(editor.document[editor.document.length - 1], 'end'));
    const type = (text: string) => act(() => editor.prosemirrorView?.dispatch(editor.prosemirrorState.tr.insertText(text)));
    return { editor, type, form, editorOf };
  };
  const pause = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const holdsWaitingFile = (strBlocks: string) => (JSON.parse(strBlocks) as CustomBlocks).some((block) => isMediaBlock(block) && !block.props.url);

  it('must not settle the document on every key while a paste waits: once the typing pauses, and at once as the page hides or the editor closes', async () => {
    const writes: string[] = [];
    // A form's own flush of its draft on a hidden page, listening before the editor mounts, as after an editor remounts
    const seenOnHide: number[] = [];
    const formFlush = () => seenOnHide.push(writes.length);
    document.addEventListener('visibilitychange', formFlush);
    onTestFinished(() => document.removeEventListener('visibilitychange', formFlush));
    const { editor, type } = await renderFormEditor(writes);
    type('Deploy');
    await act(async () => paste(editor, 'line 0\nline 1\nline 2'));
    // The paste's own writes and the file's first lines arriving
    await pause(500);
    const settled = writes.length;
    expect(texts(JSON.parse(writes[settled - 1]))).toEqual(expect.arrayContaining(['Deploy', 'line 0', 'line 2']));

    for (const key of ' failed') type(key);
    expect(writes).toHaveLength(settled);
    await pause(500);
    expect(writes).toHaveLength(settled + 1);
    expect(writes.at(-1)).toBe(JSON.stringify(settledDocument(editor)));
    expect(texts(JSON.parse(writes.at(-1) as string))).toEqual(['Deploy', 'line 0', 'line 1', 'line 2', ' failed']);

    // The form's flush finds the keys typed since the pause written, though it listened first
    type('!');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    expect(seenOnHide).toEqual([settled + 2]);
    expect(texts(JSON.parse(writes.at(-1) as string)).at(-1)).toBe(' failed!');

    type('?');
    await act(async () => root.render(null));
    expect(writes).toHaveLength(settled + 3);
    expect(texts(JSON.parse(writes.at(-1) as string)).at(-1)).toBe(' failed!?');
    expect(writes.some(holdsWaitingFile)).toBe(false);
  });

  it('must not write a cancelled document into the reset form: a reset that remounts the editor drops the write waiting for the pause', async () => {
    const writes: string[] = [];
    const { editor, type, form, editorOf } = await renderFormEditor(writes);
    await act(async () => paste(editor, 'line 0\nline 1\nline 2'));
    await pause(500);
    type('discard me');
    await act(async () => form.cancel());
    await pause(500);
    expect(texts(editorOf().document)).toEqual(['']);
    expect(form.value).toBe('');
  });

  it('must not hold back keys while only a file without pasted text waits: there is nothing to settle in', async () => {
    const writes: string[] = [];
    const { editor, type } = await renderFormEditor(writes);
    type('Photos');
    await act(async () => void insertFiles(editor, [new File(['png'], 'photo.png', { type: 'image/png' })], media));
    await pause(500);
    const settled = writes.length;
    type('!');
    expect(writes).toHaveLength(settled + 1);
    type('?');
    expect(writes).toHaveLength(settled + 2);
  });

  it('must not hold back the first key of a form that holds nothing yet: past 200 KB a paste keeps no text to write', async () => {
    const writes: string[] = [];
    const { editor, type } = await renderFormEditor(writes);
    const line = 'x'.repeat(70 * 1024);
    await act(async () => paste(editor, `${line}\n${line}\n${line}`));
    await pause(500);
    const settled = writes.length;
    type('T');
    expect(writes).toHaveLength(settled + 1);
    expect(texts(JSON.parse(writes.at(-1) as string))).toEqual(['T']);
    // Now the form holds the editor's document, and the next keys wait for a pause
    type('o');
    expect(writes).toHaveLength(settled + 1);
    await pause(500);
    expect(writes).toHaveLength(settled + 2);
  });
});
