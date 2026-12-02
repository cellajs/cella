// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core';
import i18n from 'i18next';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TKey } from '~/lib/i18n-locales';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const uploadAttachmentFiles = vi.fn();
vi.mock('~/modules/attachment/helpers/upload-file', () => ({ uploadAttachmentFiles: (files: File[]) => uploadAttachmentFiles(files) }));
const toaster = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn() }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster }));
// A shape the repair does not reach, as BlockNote then meets it
vi.mock('~/modules/common/blocknote/helpers/table-repair', () => ({ repairTables: (html: string) => html, isLayoutTable: () => false }));
// jsdom has none, and ProseMirror's own paste of HTML makes one
vi.stubGlobal('ClipboardEvent', globalThis.ClipboardEvent ?? class extends Event {});

const { locales } = await import('~/lib/i18n-locales');
const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { settledDocument } = await import('~/modules/common/blocknote/custom-file-panel/file-insertion');
const { pasteByKind } = await import('~/modules/common/blocknote/paste-handler');
const { blocksForText, putInBlocks } = await import('~/modules/common/blocknote/helpers/text-file');
const { isMediaBlock } = await import('~/modules/common/blocknote/types');

beforeAll(() => i18n.init({ lng: 'en', resources: locales, ns: ['c', 'error'], defaultNS: 'c' }));

const media = {
  organizationId: '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  tenantId: 'tenant-1',
  upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() },
};

const createPastingEditor = (maxLines: number) => {
  const editor = BlockNoteEditor.create({ schema: customSchema, pasteHandler: (context) => pasteByKind(context, media, maxLines) });
  editor.mount(document.body.appendChild(document.createElement('div')));
  onTestFinished(() => editor.unmount());
  return editor;
};
type Editor = ReturnType<typeof createPastingEditor>;

/** A paste as a browser dispatches it, and what it threw out of the paste listener. */
const paste = (editor: Editor, text: string, html?: string) => {
  const uncaught: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    event.preventDefault();
    uncaught.push(event.error);
  };
  window.addEventListener('error', onError);
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const data: Record<string, string> = { 'text/plain': text, ...(html && { 'text/html': html }) };
  Object.defineProperty(event, 'clipboardData', { value: { types: Object.keys(data), getData: (type: string) => data[type] ?? '' } });
  editor.prosemirrorView?.dom.dispatchEvent(event);
  window.removeEventListener('error', onError);
  return uncaught;
};

type Inline = { text?: string; content?: Inline[] };
const textOf = (content: unknown): string =>
  Array.isArray(content) ? content.map((part: Inline) => part.text ?? textOf(part.content)).join('') : typeof content === 'string' ? content : '';
/** A document as a person reads it: each table its rows of cell texts, every other block its text. */
const shown = (blocks: { type: string; content?: unknown }[]) =>
  blocks
    .map((block) =>
      block.type === 'table'
        ? (block.content as { rows: { cells: unknown[] }[] }).rows.map((row) =>
            row.cells.map((cell) => (typeof cell === 'string' ? cell : textOf((cell as { content: unknown }).content))),
          )
        : textOf(block.content),
    )
    .filter((block) => block !== '');

const pastedTable = `<table><tr><td>2022</td><td>Lyon</td><td>3</td></tr><tr><td rowspan="3">2023</td><td>Paris</td><td>2</td></tr></table>`;
const tableText = '2022\tLyon\t3\n2023\tParis\t2';
const tableCells = [
  ['2022', 'Lyon', '3'],
  ['2023', 'Paris', '2'],
];
const formatted = `<h2>Results</h2><p>Per city:</p>${pastedTable}`;
const formattedText = `Results\nPer city:\n${tableText}`;

describe('a paste the editor cannot build, past what the repair reaches', () => {
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
    for (const toast of Object.values(toaster)) toast.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  // BlockNote threw while it converted the table, and again out of the paste listener: nothing went in, nothing said so
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['a table alone goes in as its cells, without merges', tableText, pastedTable, [tableCells], 'c:pasted_table_without_merges'],
    ['formatted text around it goes in as its plain text', formattedText, formatted, ['Results', 'Per city:', '2022\tLyon\t3', '2023\tParis\t2'], 'c:pasted_as_plain_text'],
    ['Markdown holding it goes in as its plain text', `# Results\n\n${pastedTable}\n\nend`, undefined, ['# Results', pastedTable, 'end'], 'c:pasted_as_plain_text'],
    ['HTML BlockNote cannot parse: a paragraph without its inline content element', 'Hello', '<div data-content-type="paragraph"><p>Hello</p></div>', ['Hello'], 'c:pasted_as_plain_text'],
    ['a table alone keeps its caption as a line', tableText, pastedTable.replace('<table>', '<table><caption>Results</caption>'), ['Results', tableCells], 'c:pasted_table_without_merges'],
  ] as [string, string, string | undefined, unknown[], TKey][])('inline: %s, with a toast that says so', (_name, text, html, expected, toast) => {
    const editor = createPastingEditor(40);
    const uncaught = paste(editor, text, html);
    expect([shown(editor.document), uncaught, toaster.warning.mock.calls]).toEqual([expected, [], [[i18n.t(toast)]]]);
  });

  it('past the line limit: a table alone keeps its cells in the stored document and after a failed upload', async () => {
    const refusals: (() => void)[] = [];
    uploadAttachmentFiles.mockImplementation(() => new Promise((_, reject) => refusals.push(() => reject(new Error('refused')))));
    const editor = createPastingEditor(1);
    paste(editor, tableText, pastedTable);
    expect(shown(settledDocument(editor))).toEqual([tableCells]);

    for (const refuse of refusals) refuse();
    await vi.waitFor(() => expect(editor.document.filter(isMediaBlock)).toEqual([]));
    expect(shown(editor.document)).toEqual([tableCells]);
  });

  // Nothing went in and nothing said so
  it('must not say nothing where the clipboard holds no plain text to put in', () => {
    const editor = createPastingEditor(40);
    const uncaught = paste(editor, '', '<div data-content-type="paragraph"><p>Hello</p></div>');
    expect([shown(editor.document), uncaught, toaster.warning.mock.calls]).toEqual([[], [], [[i18n.t('c:paste_failed')]]]);
  });

  it('past the line limit: formatted text becomes a file of its plain text, with a toast that says so', () => {
    uploadAttachmentFiles.mockImplementation(() => new Promise(() => {}));
    const editor = createPastingEditor(1);
    const uncaught = paste(editor, formattedText, formatted);
    expect([editor.document.filter(isMediaBlock).map((block) => block.props.name), uncaught]).toEqual([['Pasted text.txt'], []]);
    expect(shown(settledDocument(editor))).toEqual(['Results', 'Per city:', '2022\tLyon\t3', '2023\tParis\t2']);
    // It said "it went in as plain text" of a file
    expect(toaster.warning.mock.calls).toEqual([[i18n.t('c:pasted_as_plain_text_file')]]);
  });

  // It said "Too large to put in" of a file a few hundred bytes long
  it('must not call a file whose table cannot be built too large to put in', () => {
    const editor = createPastingEditor(40);
    editor.replaceBlocks(editor.document, [{ type: 'file', props: { name: 'Report.md', url: 'id' } }]);
    const file = editor.document[0].id;
    expect(putInBlocks(editor, file, blocksForText(editor, { type: 'markdown' }, `# Report\n\n${pastedTable}\n`))).toBe('unbuildable');
    expect(putInBlocks(editor, file, blocksForText(editor, { type: 'markdown' }, '# Report\n\nfine'))).toBeUndefined();
    expect(shown(editor.document)).toEqual(['Report', 'fine']);
  });
});
