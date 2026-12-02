// @vitest-environment jsdom
import { BlockNoteEditor, docToBlocks } from '@blocknote/core';
import { blocksToYXmlFragment, yXmlFragmentToBlocks } from '@blocknote/core/yjs';
import { Fragment, type Node as PMNode, Slice } from 'prosemirror-model';
import { NodeSelection } from 'prosemirror-state';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { documentRequestBytes, maxDocumentRequestBytes } from 'shared/utils/document-limits';
import { bracketDepth } from 'shared/utils/nests-too-deep';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { CustomBlockNoteEditor } from '~/modules/common/blocknote/types';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const { toaster, uploadAttachmentFiles } = vi.hoisted(() => ({
  toaster: Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), close: vi.fn() }),
  uploadAttachmentFiles: vi.fn((_files: File[], _organizationId?: string) => new Promise<unknown>(() => {})),
}));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster }));
vi.mock('i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('i18next')>();
  const t = (key: string) => key;
  return { ...actual, t, default: { ...actual.default, t } };
});
vi.mock('~/modules/attachment/helpers/upload-file', () => ({ uploadAttachmentFiles }));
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
const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { changeWithinLimit, replaceBlock, requestBytes } = await import('~/modules/common/blocknote/helpers/text-file');
const { settledDocument } = await import('~/modules/common/blocknote/custom-file-panel/file-insertion');
const { measureDocument } = await import('~/modules/common/blocknote/document-guard-extension');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Block = { id?: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: Block[] };
type Editor = CustomBlockNoteEditor;

const limit = maxDocumentRequestBytes;
const words = 'the release notes list every change by area and name who checks each one before the tag goes out'.split(' ');
const prose = (n: number, from = 0) => Array.from({ length: n }, (_, i) => words[(from + i) % words.length]).join(' ');
const para = (text: string, children: Block[] = []): Block => ({ id: crypto.randomUUID(), type: 'paragraph', content: text, children });
/** Paragraphs of prose whose request bytes come to about `bytes`. */
const proseOf = (bytes: number) => Array.from({ length: Math.max(1, Math.floor((bytes - 2) / 410)) }, (_, i) => para(prose(30, i)));

const media = {
  organizationId: '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  tenantId: 'tenant-1',
  upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() },
};
const headless = BlockNoteEditor.create({ schema: customSchema, _headless: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const renderEditor = async (props: {
  defaultValue?: string;
  collaboration?: Parameters<typeof BlockNote>[0]['collaboration'];
  withMedia?: boolean;
}) => {
  await act(async () =>
    root.render(
      createElement(BlockNote, { id: 'doc', updateData: () => {}, media: props.withMedia ? media : undefined, pastedTextMaxLines: 40, ...props }),
    ),
  );
  type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: Editor } } } };
  return container.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as Editor;
};

const bytesOf = (editor: Editor) => requestBytes(docToBlocks(editor.prosemirrorState.doc));
const levelsOf = (blocks: { children: unknown[] }[]): number =>
  blocks.reduce((max, block) => Math.max(max, 1 + levelsOf(block.children as { children: unknown[] }[])), 0);
const textsOf = (blocks: { content?: unknown; children: unknown[] }[]): string[] =>
  blocks.flatMap((block) => [
    ...(Array.isArray(block.content) ? [block.content.map((part) => ('text' in part ? part.text : '')).join('')] : []),
    ...textsOf(block.children as never),
  ]);

/** The end of the text of the top-level block at `index`. */
const endOfBlock = (doc: PMNode, index: number) => {
  let pos = -1;
  doc.firstChild?.forEach((child, offset, at) => {
    if (at === index) pos = 1 + offset + 1 + (child.firstChild?.nodeSize ?? 2) - 1;
  });
  return pos;
};
const lastBlock = (doc: PMNode) => (doc.firstChild?.childCount ?? 1) - 1;

/** Pads the last block's text until the document's request bytes are `target`. */
const fillTo = async (editor: Editor, target: number) => {
  const view = editor.prosemirrorView!;
  const missing = target - bytesOf(editor);
  if (missing > 0)
    await act(async () => view.dispatch(view.state.tr.insertText('x'.repeat(missing), endOfBlock(view.state.doc, lastBlock(view.state.doc)))));
  expect(bytesOf(editor)).toBe(target);
};

const type = (editor: Editor, text: string, at = 3) =>
  act(async () => {
    const view = editor.prosemirrorView!;
    view.dispatch(view.state.tr.insertText(text, endOfBlock(view.state.doc, at)));
  });

const paste = (editor: Editor, data: Record<string, string>) =>
  act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { types: Object.keys(data), getData: (kind: string) => data[kind] ?? '' } });
    editor.prosemirrorView?.dom.dispatchEvent(event);
  });

const tab = (editor: Editor) =>
  act(async () => void editor.prosemirrorView?.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })));

const titles = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([title]) => title);

const key = (editor: Editor, name: string, modifiers: Record<string, boolean> = {}) =>
  act(
    async () =>
      void editor.prosemirrorView?.dom.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...modifiers })),
  );

const idOf = (editor: Editor, text: string) => {
  let found = '';
  editor.forEachBlock((block) => {
    if (textsOf([block as never])[0] === text) found = block.id;
    return !found;
  });
  return found;
};

const fileBlocks = <T extends { type: string }>(blocks: T[]) => blocks.filter((block) => block.type === 'file');
const lines = Array.from({ length: 50 }, (_, i) => `line ${i} ${prose(6, i)}`).join('\n');

describe('the document guard, standalone', () => {
  it('must not take a key that passes the size the server refuses, and takes a deletion past it', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 4000)) });
    await fillTo(editor, limit - 3);
    await type(editor, 'abc');
    expect(bytesOf(editor)).toBe(limit);
    await type(editor, 'd');
    await type(editor, 'e');
    expect(bytesOf(editor)).toBe(limit);
    await act(async () => {
      const view = editor.prosemirrorView!;
      const end = endOfBlock(view.state.doc, 3);
      view.dispatch(view.state.tr.delete(end - 2, end));
    });
    expect(bytesOf(editor)).toBe(limit - 2);
    expect(titles(toaster.warning)).toEqual(['c:description_full', 'c:description_full']);
  });

  it('must not take text whose escaping passes the limit, though its characters fit', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 20_000)) });
    await fillTo(editor, limit - 9000);
    // A quote mark and a backslash take 4 request bytes each: 2,500 of them take 10,000
    await type(editor, '"\\'.repeat(1250));
    expect(bytesOf(editor)).toBe(limit - 9000);
  });

  it('must not paste formatted text from Google Docs past the limit', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 6000)) });
    await fillTo(editor, limit - 2000);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    const lines = Array.from({ length: 60 }, (_, i) => prose(12, i));
    await paste(editor, {
      'text/plain': lines.join('\n'),
      'text/html': `<meta charset="utf-8"><b id="docs-internal-guid-1234"><p>${lines.join('</p><p>')}</p></b>`,
    });
    expect(bytesOf(editor)).toBe(limit - 2000);
    expect(titles(toaster.warning)).toEqual(['c:paste_too_large']);
  });

  it('must not let the editor fill a pasted ragged table past the limit', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 60_000)) });
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    const before = bytesOf(editor);
    // 1.3 KB of HTML that prosemirror-tables fills to 1,600 cells, about 270 KB
    const html = `<table><tr>${Array.from({ length: 40 }, (_, cell) => `<td>h${cell}</td>`).join('')}</tr>${Array.from({ length: 39 }, (_, row) => `<tr><td>r${row}</td></tr>`).join('')}</table>`;
    await paste(editor, { 'text/html': html, 'text/plain': 'h0\nr0' });
    expect(bytesOf(editor)).toBe(before);
  });

  it('must not nest a block past 9 levels with Tab', async () => {
    const chain = (level: number): Block =>
      level < 8 ? para(`level ${level}`, [chain(level + 1)]) : para('level 8', [para('level 9 a'), para('level 9 b')]);
    const editor = await renderEditor({ defaultValue: JSON.stringify([chain(1), para('top a'), para('top b')]) });
    await act(async () => editor.setTextCursorPosition(idOf(editor, 'level 9 b'), 'end'));
    await tab(editor);
    expect(levelsOf(editor.document)).toBe(9);
    expect(titles(toaster)).toEqual(['c:nesting_limit.text']);
    await act(async () => editor.setTextCursorPosition(idOf(editor, 'top b'), 'end'));
    await tab(editor);
    expect(editor.document.map((block) => textsOf([block])[0])).toEqual(['level 1', 'top a']);
  });

  it('lifts the levels of a pasted list past 9 to level 9 and keeps its text', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify([para('start'), para('')]) });
    await act(async () => editor.setTextCursorPosition(editor.document[1], 'end'));
    const items = Array.from({ length: 12 }, (_, i) => `item ${i + 1}`);
    const html = `${items.map((item) => `<ul><li>${item}`).join('')}${'</li></ul>'.repeat(items.length)}`;
    await paste(editor, { 'text/html': html, 'text/plain': items.join('\n') });
    expect(levelsOf(editor.document)).toBe(9);
    expect(textsOf(editor.document).filter((text) => text.startsWith('item'))).toEqual(items);
    expect(toaster).not.toHaveBeenCalled();
  });

  it('must not paste text larger than the room left inline: it becomes a file', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 6000)), withMedia: true });
    await fillTo(editor, limit - 5000);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    await paste(editor, { 'text/plain': Array.from({ length: 30 }, (_, i) => prose(60, i)).join('\n') });
    expect(editor.document.filter((block) => block.type === 'file').map((block) => block.props.name)).toEqual(['c:pasted_text.txt']);
    expect(uploadAttachmentFiles).toHaveBeenCalledTimes(1);
  });

  it('must not upload pasted text or a pasted file whose block and what its upload fills in cannot both go in', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 6000)), withMedia: true });
    // Room for a file block as it goes in, not for its excerpt, address and ids once uploaded
    await fillTo(editor, limit - 420);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    await paste(editor, { 'text/plain': Array.from({ length: 50 }, (_, i) => prose(8, i)).join('\n') });
    await act(async () => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
      Object.defineProperty(event, 'clipboardData', { value: { types: ['Files'], files: [file], getData: () => '' } });
      editor.prosemirrorView?.dom.dispatchEvent(event);
    });
    expect(bytesOf(editor)).toBe(limit - 420);
    expect(uploadAttachmentFiles).not.toHaveBeenCalled();
    expect(titles(toaster.warning)).toEqual(['c:paste_too_large', 'c:paste_too_large']);
  });

  const pasteFiles = (editor: Editor, files: File[]) =>
    act(async () => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { types: ['Files'], files, getData: () => '' } });
      editor.prosemirrorView?.dom.dispatchEvent(event);
    });
  const uploaded = (files: File[]) =>
    files.map((file, index) => ({
      id: `0199a1b2-c3d4-7e5f-8a6b-00000000000${index}`,
      filename: file.name,
      contentType: file.type,
      size: file.size,
      keys: { original: `org/user/${file.name}` },
      publicBucket: false,
    }));

  it('must not leave a file block empty whose name and excerpt take more than a small file would', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 20_000)), withMedia: true });
    await fillTo(editor, limit - 4096);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    // A name of quote marks and backslashes, 254 characters, and an excerpt of control characters: each escaped twice
    await pasteFiles(editor, [new File(['\u0001'.repeat(400)], `${'"\\'.repeat(125)}.txt`, { type: 'text/plain' })]);
    expect([fileBlocks(editor.document).length, uploadAttachmentFiles.mock.calls.length, bytesOf(editor)]).toEqual([0, 0, limit - 4096]);
    expect(titles(toaster.warning)).toEqual(['c:paste_too_large']);
  });

  it('must not leave a file block empty when its room was typed into during its upload', async () => {
    let finish: (rows: unknown) => void = () => {};
    uploadAttachmentFiles.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 20_000)), withMedia: true });
    await fillTo(editor, limit - 4150);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
    await pasteFiles(editor, [file]);
    // Its excerpt is read and put in first: only the upload's own props are left to come
    await vi.waitFor(() => expect(fileBlocks(editor.document)[0]?.props).toMatchObject({ excerpt: 'notes' }));
    await type(editor, 'x'.repeat(limit - bytesOf(editor)), 1);
    expect(bytesOf(editor)).toBe(limit);
    await act(async () => finish(uploaded([file])));
    await vi.waitFor(() => expect(fileBlocks(editor.document)[0]?.props).toMatchObject({ url: uploaded([file])[0].id }));
  });

  it('puts in the files there is room for and says how many are left out', async () => {
    uploadAttachmentFiles.mockImplementationOnce(() => new Promise(() => {}));
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 30_000)), withMedia: true });
    await fillTo(editor, limit - 10_000);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    await pasteFiles(
      editor,
      [0, 1, 2].map((index) => new File(['notes'], `n${index}.txt`, { type: 'text/plain' })),
    );
    expect(fileBlocks(editor.document).map((block) => (block.props as { name: string }).name)).toEqual(['n0.txt', 'n1.txt']);
    expect(uploadAttachmentFiles.mock.calls.map(([files]) => files.length)).toEqual([2]);
    expect(toaster.warning.mock.calls).toEqual([['c:files_left_out.text']]);
  });

  it('must not take a Put in past the limit for one that fits', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 20_000)) });
    await fillTo(editor, limit - 3000);
    const anchor = editor.document[2];
    const blocks = proseOf(10_000).map(({ id: _id, ...block }) => block);
    let changed: boolean | undefined;
    await act(async () => {
      changed = changeWithinLimit(editor, [replaceBlock(anchor.id, [anchor, ...blocks] as never)]);
    });
    expect([changed, bytesOf(editor)]).toEqual([false, limit - 3000]);
    expect(toaster.warning).not.toHaveBeenCalled();
  });

  it('must not store a file block waiting for its upload whose text does not fit', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 30_000)), withMedia: true });
    await fillTo(editor, limit - 5000);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    await paste(editor, { 'text/plain': lines });
    expect(fileBlocks(editor.document)).toHaveLength(1);
    const settled = settledDocument(editor);
    expect(fileBlocks(settled)).toEqual([]);
    expect(JSON.stringify(settled)).not.toContain('line 49 ');
  });

  it('puts in the text of a failed upload that fits once its file block is out', async () => {
    const pasteFailing = async (editor: Editor) => {
      uploadAttachmentFiles.mockImplementationOnce(() => Promise.reject(new Error('offline')));
      await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
      await paste(editor, { 'text/plain': lines });
      await vi.waitFor(() => expect(fileBlocks(editor.document)).toEqual([]));
    };
    const roomy = await renderEditor({ defaultValue: JSON.stringify(proseOf(30_000)), withMedia: true });
    const before = bytesOf(roomy);
    await pasteFailing(roomy);
    const added = bytesOf(roomy) - before;
    await act(async () => root.unmount());
    root = createRoot(container);
    // Room for the text alone, not for the text beside its file block
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 30_000)), withMedia: true });
    await fillTo(editor, limit - added - 100);
    await pasteFailing(editor);
    expect(JSON.stringify(editor.document)).toContain('line 49 ');
    expect(bytesOf(editor)).toBe(limit - 100);
  });

  it('must not drop what plugins append to a paste: the links of pasted addresses go in with it, or nothing does', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 30_000)) });
    await fillTo(editor, limit - 9000);
    await act(async () => editor.setTextCursorPosition(editor.document[2], 'end'));
    // 4 KB of text, and about 80 KB once the paste rule links each address
    await paste(editor, { 'text/plain': 'a.co '.repeat(800).trim() });
    expect(JSON.stringify(editor.document)).not.toContain('a.co a.co');
    expect(bytesOf(editor)).toBe(limit - 9000);
    expect(titles(toaster.warning)).toEqual(['c:paste_too_large']);
  });

  it('must not flatten blocks a keyboard move takes past 9 levels', async () => {
    const chain = (level: number): Block => para(`level ${level}`, level < 8 ? [chain(level + 1)] : []);
    const editor = await renderEditor({ defaultValue: JSON.stringify([chain(1), para('mover', [para('m2', [para('m3')])]), para('end')]) });
    await act(async () => editor.setTextCursorPosition(idOf(editor, 'mover'), 'end'));
    // Each press takes it a level deeper, into the block above: the seventh would put its last block at level 10
    for (let press = 0; press < 8; press++) await key(editor, 'ArrowUp', { shiftKey: true, ctrlKey: true });
    expect(levelsOf(editor.document)).toBe(9);
    expect([editor.getParentBlock(idOf(editor, 'm3'))?.id, editor.getParentBlock(idOf(editor, 'm2'))?.id]).toEqual([
      idOf(editor, 'm2'),
      idOf(editor, 'mover'),
    ]);
    expect(titles(toaster)).toEqual(['c:nesting_limit.text', 'c:nesting_limit.text']);
  });

  it('must not call a description full that a large insert would take past the limit from half full', async () => {
    const editor = await renderEditor({ defaultValue: JSON.stringify(proseOf(440_000)) });
    const before = bytesOf(editor);
    await act(async () => void editor.insertBlocks(proseOf(500_000).map(({ id: _id, ...block }) => block) as never, editor.document[2].id, 'after'));
    expect(bytesOf(editor)).toBe(before);
    expect(titles(toaster.warning)).toEqual(['c:add_too_large.text']);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(0);
  });

  it('must let a checklist item be unticked at the limit', async () => {
    // With its id: a missing one is given on a timer after the block renders
    const check = { id: crypto.randomUUID(), type: 'checklistItem', props: { checked: true, checkboxId: 'box-1' }, content: 'done item' };
    const editor = await renderEditor({ defaultValue: JSON.stringify([...proseOf(limit - 6000), check]) });
    await act(async () => {
      const view = editor.prosemirrorView!;
      view.dispatch(view.state.tr.insertText('x'.repeat(limit - bytesOf(editor)), endOfBlock(view.state.doc, 2)));
    });
    expect(bytesOf(editor)).toBe(limit);
    await act(async () => void editor.updateBlock(check.id, { props: { checked: false } } as never));
    expect(editor.getBlock(check.id)?.props).toMatchObject({ checked: false });
    expect(toaster.warning).not.toHaveBeenCalled();
  });
});

describe('the document guard, across editors', () => {
  type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: Editor } } } };
  const mounted: { root: Root; element: HTMLDivElement }[] = [];
  afterEach(async () => {
    for (const { root: other, element } of mounted.splice(0)) {
      await act(async () => other.unmount());
      element.remove();
    }
  });
  const renderOther = async (id: string, blocks: Block[]) => {
    const element = document.body.appendChild(document.createElement('div'));
    const other = createRoot(element);
    mounted.push({ root: other, element });
    await act(async () => other.render(createElement(BlockNote, { id, updateData: () => {}, defaultValue: JSON.stringify(blocks) })));
    return element.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as Editor;
  };
  const blockAt = (editor: Editor, text: string) => {
    const { doc } = editor.prosemirrorView!.state;
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.attrs.id === idOf(editor, text)) at = pos;
      return at < 0;
    });
    return { from: at, to: at + (doc.nodeAt(at)?.nodeSize ?? 0) };
  };
  const remove = (editor: Editor, text: string) =>
    act(async () => {
      const view = editor.prosemirrorView!;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, blockAt(editor, text).from)));
      view.dispatch(view.state.tr.deleteSelection());
    });
  const heldText = 'dragged '.repeat(800).trim();

  it('must not take dragged blocks out of the editor they came from when the editor they are dropped in refuses them', async () => {
    const target = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 6000)) });
    await fillTo(target, limit - 2000);
    const source = await renderOther('source', [para('stays'), para(heldText), para('end')]);
    const unrelated = await renderOther('unrelated', [para('alpha'), para('beta')]);
    // As BlockNote's drag between editors: each editor holds the dragged blocks as its drag, the one dropped in inserts them,
    // then the one they came from deletes its selection
    const { from, to } = blockAt(source, heldText);
    const view = target.prosemirrorView!;
    const dragged = view.state.schema.nodeFromJSON(source.prosemirrorView!.state.doc.slice(from, to).content.firstChild?.toJSON());
    const slice = new Slice(Fragment.from(dragged), 0, 0);
    view.dragging = { slice, move: true };
    await act(async () => view.dispatch(view.state.tr.insert(endOfBlock(view.state.doc, 2) + 2, slice.content).setMeta('uiEvent', 'drop')));
    view.dragging = null;
    expect(bytesOf(target)).toBe(limit - 2000);
    await remove(unrelated, 'alpha');
    await remove(source, 'stays');
    expect([textsOf(unrelated.document), textsOf(source.document)]).toEqual([['beta'], [heldText, 'end']]);
    await remove(source, heldText);
    expect(textsOf(source.document)).toEqual([heldText, 'end']);
    // Later, deleting them is deleting them
    await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
    await remove(source, heldText);
    expect(textsOf(source.document)).toEqual(['end']);
  });

  it('must not refuse a deletion in another editor after a drop from another app was refused', async () => {
    const target = await renderEditor({ defaultValue: JSON.stringify(proseOf(limit - 6000)) });
    await fillTo(target, limit - 100);
    const other = await renderOther('other', [para('alpha'), para(heldText), para('end')]);
    const view = target.prosemirrorView!;
    const { schema } = view.state;
    const block = schema.nodes.blockContainer.create({ id: crypto.randomUUID() }, schema.nodes.paragraph.create(null, schema.text(heldText)));
    await act(async () => view.dispatch(view.state.tr.insert(endOfBlock(view.state.doc, 2) + 2, block).setMeta('uiEvent', 'drop')));
    expect(bytesOf(target)).toBe(limit - 100);
    await remove(other, heldText);
    expect(textsOf(other.document)).toEqual(['alpha', 'end']);
  });
});

describe('the document guard, collaborative', () => {
  const collaborative = async (content: number | Block[]) => {
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('document-store');
    doc.transact(() => blocksToYXmlFragment(headless, (typeof content === 'number' ? proseOf(content) : content) as never, fragment));
    const editor = await renderEditor({
      collaboration: { provider: { awareness: new Awareness(doc) }, fragment, user: { name: 'a', color: '#000000' } },
    });
    let updates = 0;
    doc.on('update', () => updates++);
    return { doc, fragment, editor, updates: () => updates };
  };

  /** A peer's edit made in a Y.Doc of its own, as the relay or the HTTP pull delivers it. */
  const peerAppends = (doc: Y.Doc, blocks: Block[]) => {
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    const fragment = peer.getXmlFragment('document-store');
    const current = yXmlFragmentToBlocks(headless, fragment);
    let update: Uint8Array = new Uint8Array();
    peer.on('update', (next: Uint8Array) => {
      update = next;
    });
    peer.transact(() => blocksToYXmlFragment(headless, [...current, ...blocks] as never, fragment));
    return update;
  };

  const sameAsFragment = (editor: Editor, fragment: Y.XmlFragment) =>
    JSON.stringify(editor.document) === JSON.stringify(yXmlFragmentToBlocks(editor, fragment));

  it('must not send a key past the limit to the Y.Doc, and lets the relay and the HTTP pull past it', async () => {
    const { doc, fragment, editor, updates } = await collaborative(limit - 3000);
    await fillTo(editor, limit - 2);
    const sent = updates();
    await type(editor, 'abc', 2);
    expect([bytesOf(editor), updates() - sent]).toEqual([limit - 2, 0]);

    await act(async () => Y.applyUpdate(doc, peerAppends(doc, proseOf(16_000)), {}));
    await act(async () => Y.applyUpdate(doc, peerAppends(doc, proseOf(16_000)), 'http'));
    const past = bytesOf(editor);
    expect(past).toBeGreaterThan(limit + 30_000);
    expect(sameAsFragment(editor, fragment)).toBe(true);

    await act(async () => {
      const view = editor.prosemirrorView!;
      const end = endOfBlock(view.state.doc, 4);
      view.dispatch(view.state.tr.delete(end - 10, end));
    });
    expect(bytesOf(editor)).toBe(past - 10);
    await type(editor, 'z', 4);
    expect(bytesOf(editor)).toBe(past - 10);
  });

  it('reverses at once a collaborative undo that passes the limit', async () => {
    const { doc, fragment, editor } = await collaborative(limit - 120_000);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await act(async () => editor.removeBlocks(editor.document.slice(10, 160).map((block) => block.id)));
    await new Promise((resolve) => setTimeout(resolve, 600));
    await act(async () => Y.applyUpdate(doc, peerAppends(doc, proseOf(150_000)), {}));
    const beforeUndo = bytesOf(editor);
    expect(beforeUndo + 60_000).toBeGreaterThan(limit);
    await act(
      async () =>
        void editor.prosemirrorView?.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })),
    );
    await act(async () => Promise.resolve());
    expect(bytesOf(editor)).toBe(beforeUndo);
    expect(sameAsFragment(editor, fragment)).toBe(true);
    expect(titles(toaster.warning)).toEqual(['c:undo_too_large']);
  });

  it('reverses at once a collaborative undo that nests past 9 levels', async () => {
    // Levels past 9 from before the guard: taking them out goes in, putting them back does not
    const deep = (level: number): Block => para(`level ${level}`, level < 12 ? [deep(level + 1)] : []);
    const { editor } = await collaborative([deep(1), para('end')]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await act(async () => void editor.removeBlocks([idOf(editor, 'level 10')]));
    expect(levelsOf(editor.document)).toBe(9);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await key(editor, 'z', { ctrlKey: true });
    await act(async () => Promise.resolve());
    expect(levelsOf(editor.document)).toBe(9);
    expect(titles(toaster)).toEqual(['c:nesting_limit.text']);
  });
});

describe('the measure the guard keeps', () => {
  const run = (text: string, styles: Record<string, boolean> = {}) => ({ type: 'text', text, styles });
  // biome-ignore format: one kind of document a line
  const kinds: Record<string, (n: number) => Block[]> = {
    prose: (n) => proseOf(n * 410),
    'styled runs': (n) => Array.from({ length: n }, (_, i) => ({ type: 'paragraph', content: [run(prose(3, i), { bold: true }), run(` ${prose(3, i + 1)} `), run(prose(3, i + 2), { italic: true, strike: true })] })),
    links: (n) => Array.from({ length: n }, (_, i) => ({ type: 'paragraph', content: [run(`${prose(5, i)} `), { type: 'link', href: `https://example.com/notes/${i}?ref="board"&view=card`, content: [run('details')] }] })),
    table: (n) => [{ type: 'table', content: { type: 'tableContent', rows: Array.from({ length: n }, (_, r) => ({ cells: Array.from({ length: 4 }, (_, c) => `r${r}c${c} "${words[(r + c) % words.length]}"`) })) } }],
    'code with quote marks and backslashes': (n) => Array.from({ length: n }, (_, i) => ({ type: 'codeBlock', props: { language: 'typescript' }, content: `const a${i} = "x\\\\y";\nconsole.log('"quoted"');` })),
    'empty blocks': (n) => Array.from({ length: n }, () => ({ type: 'paragraph' })),
    checklist: (n) => Array.from({ length: n }, (_, i) => ({ type: 'checklistItem', props: { checked: i % 2 === 0 }, content: prose(6, i) })),
    'nested 30 deep': (n) => Array.from({ length: Math.max(1, Math.round(n / 30)) }, () => { const chain = (level: number): Block => para(prose(4, level), level < 30 ? [chain(level + 1)] : []); return chain(1); }),
    'CJK and emoji': (n) => Array.from({ length: n }, (_, i) => para(`发布说明按领域列出每项更改 ${'🚀✅'.repeat(4)} ${i}`)),
    'image captions': (n) => Array.from({ length: n }, (_, i) => ({ type: 'image', props: { name: `photo-${i}.png`, caption: prose(40, i) } })),
  };

  const mounted = (blocks: Block[]) => {
    const editor = BlockNoteEditor.create({ schema: customSchema, initialContent: blocks as never });
    editor.mount(document.body.appendChild(document.createElement('div')));
    return editor;
  };
  const rule = (doc: PMNode) => {
    const json = JSON.stringify(docToBlocks(doc));
    return { bytes: documentRequestBytes(json), brackets: bracketDepth(json), levels: levelsOf(docToBlocks(doc)) };
  };

  it.each(Object.keys(kinds))('equals the rule the server writes descriptions by, for %s', (kind) => {
    for (const n of [3, 120]) {
      const editor = mounted(kinds[kind](n));
      const { doc } = editor.prosemirrorState;
      expect(measureDocument(doc)).toEqual(rule(doc));
      editor._tiptapEditor.destroy();
    }
  });

  it('stays equal to the rule through edits that keep most of the document', () => {
    const editor = mounted([...kinds.prose(40), ...kinds.links(10), ...kinds.table(5), ...kinds['nested 30 deep'](30)]);
    const view = editor.prosemirrorView!;
    const check = () => expect(measureDocument(view.state.doc)).toEqual(rule(view.state.doc));
    for (let i = 0; i < 20; i++) {
      const pos = Math.floor((view.state.doc.content.size * (i + 1)) / 22);
      if (view.state.doc.resolve(pos).parent.inlineContent) view.dispatch(view.state.tr.insertText('"é🚀\\', pos));
      check();
    }
    editor.insertBlocks(kinds['styled runs'](20) as never, editor.document[3], 'after');
    check();
    editor.setTextCursorPosition(editor.document[10], 'end');
    editor.nestBlock();
    check();
    editor.removeBlocks(editor.document.slice(20, 40).map((block) => block.id));
    check();
    editor._tiptapEditor.destroy();
  });
});
