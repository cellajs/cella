// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { watchPageMedia } from '~/modules/common/blocknote/tests/page-media';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const uploadAttachmentFiles = vi.fn();
vi.mock('~/modules/attachment/helpers/upload-file', () => ({ uploadAttachmentFiles: (files: File[]) => uploadAttachmentFiles(files) }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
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
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The host of a pasted picture learns of every paste that builds it in the page
const fetched = watchPageMedia(/outside\.test/);

const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { settledDocument } = await import('~/modules/common/blocknote/custom-file-panel/file-insertion');
const { pasteByKind } = await import('~/modules/common/blocknote/paste-handler');
const { pastedMediaExtension } = await import('~/modules/common/blocknote/custom-file-panel/pasted-media-extension');
const { blocksForText, changeWithinLimit, replaceBlock } = await import('~/modules/common/blocknote/helpers/text-file');
const { repairTables } = await import('~/modules/common/blocknote/helpers/table-repair');
const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { isMediaBlock } = await import('~/modules/common/blocknote/types');

const media = {
  organizationId: '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  tenantId: 'tenant-1',
  upload: { mediaMode: 'private-attachment' as const, persist: vi.fn() },
};

/** A mounted editor whose pastes past `maxLines` lines become files; pictures of other sites come in as lines, as in the app's editor. */
const createPastingEditor = (maxLines: number) => {
  const editor = BlockNoteEditor.create({
    schema: customSchema,
    pasteHandler: (context) => pasteByKind(context, media, maxLines),
    extensions: [pastedMediaExtension({ getOrganizationId: () => media.organizationId, getMedia: () => undefined })],
  });
  editor.mount(document.body.appendChild(document.createElement('div')));
  onTestFinished(() => editor.unmount());
  return editor;
};
type Editor = ReturnType<typeof createPastingEditor>;

/** A paste as a browser dispatches it, and what it threw out of the paste listener. */
const paste = (editor: Editor, text: string, html?: string, more: Record<string, string> = {}) => {
  const uncaught: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    event.preventDefault();
    uncaught.push(event.error);
  };
  window.addEventListener('error', onError);
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const data: Record<string, string> = { 'text/plain': text, ...(html && { 'text/html': html }), ...more };
  Object.defineProperty(event, 'clipboardData', { value: { types: Object.keys(data), getData: (type: string) => data[type] ?? '' } });
  editor.prosemirrorView?.dom.dispatchEvent(event);
  window.removeEventListener('error', onError);
  return uncaught;
};

type Inline = { type?: string; text?: string; content?: Inline[] };
const textOf = (content: unknown): string =>
  Array.isArray(content) ? content.map((part: Inline) => part.text ?? textOf(part.content)).join('') : typeof content === 'string' ? content : '';
type Cell = string | { content: unknown; props?: { colspan?: number; rowspan?: number } };
const cellLabel = (cell: Cell) => {
  if (typeof cell === 'string') return cell;
  const { colspan = 1, rowspan = 1 } = cell.props ?? {};
  return [textOf(cell.content).trim(), colspan > 1 || rowspan > 1 ? `${colspan}x${rowspan}` : ''].filter(Boolean).join(' ');
};

/** A document as a person reads it: each table its rows of cells, a merged cell with its columns by rows, every other block its text. */
const shown = (blocks: { type: string; content?: unknown }[]) =>
  blocks
    .map((block) =>
      block.type === 'table' ? (block.content as { rows: { cells: Cell[] }[] }).rows.map((row) => row.cells.map(cellLabel)) : textOf(block.content),
    )
    .filter((block) => block !== '');

const tr = (...cells: string[]) => `<tr>${cells.join('')}</tr>`;
const td = (text: string, attrs = '') => `<td${attrs && ` ${attrs}`}>${text}</td>`;
const th = (text: string, attrs = '') => `<th${attrs && ` ${attrs}`}>${text}</th>`;
const wiki = (rows: string) => `<meta charset='utf-8'><table class="wikitable sortable"><tbody>${rows}</tbody></table>`;
const ctd = (text: string, spans = 'rowspan="1" colspan="1"') => `<td ${spans} colorname="" data-colwidth="253"><p>${text}</p></td>`;
const confluence = (rows: string) =>
  `<meta charset='utf-8'><div class="pm-table-container"><div class="pm-table-wrapper"><table data-number-column="false" data-layout="default"><colgroup><col style="width: 253px;"><col style="width: 253px;"><col style="width: 253px;"></colgroup><tbody>${rows}</tbody></table></div></div>`;
const tableText = (rows: string[][]) => rows.map((cells) => cells.join('\t')).join('\n');

type Shape = { text: string; html?: string; markdown?: boolean };

const mailchimp = (picture: string) =>
  `<table border="0" cellpadding="0" cellspacing="0" width="100%" id="bodyTable"><tr><td align="center" valign="top" id="bodyCell"><table border="0" cellpadding="0" cellspacing="0" width="100%" class="mcnTextBlock"><tbody class="mcnTextBlockOuter"><tr><td valign="top" class="mcnTextBlockInner"><table align="left" border="0" cellpadding="0" cellspacing="0" width="100%" class="mcnTextContentContainer"><tbody><tr><td valign="top" class="mcnTextContent"><h1>Hello</h1><p>First paragraph with a <a href="https://example.test/x">link</a>.</p></td></tr></tbody></table></td></tr></tbody></table>${picture && `<table border="0" cellpadding="0" cellspacing="0" width="100%" class="mcnImageBlock"><tbody><tr><td class="mcnImageContent">${picture}</td></tr></tbody></table>`}</td></tr></table>`;
type Shown = (string | string[][])[];

// Each as its source writes the clipboard; what it shows is the browser's own layout of the copied HTML
// biome-ignore format: one case a line reads as a table
const shapes: [string, Shape, Shown][] = [
  ['the last rows of a web table, the last starting a merge of 3 (Wikipedia)', { text: '2022\tLyon\t3\n2023\tParis\t2', html: wiki(tr(td('2022'), td('Lyon'), td('3')) + tr(td('2023', 'rowspan="3"'), td('Paris'), td('2'))) }, [[['2022', 'Lyon', '3'], ['2023', 'Paris', '2']]]],
  ['the same in a Confluence page, its cells holding paragraphs', { text: 'Search\tBo\tdone\nAPI\tTokens\tCy', html: confluence(tr(ctd('Search'), ctd('Bo'), ctd('done')) + tr(ctd('API', 'rowspan="3" colspan="1"'), ctd('Tokens'), ctd('Cy'))) }, [[['Search', 'Bo', 'done'], ['API', 'Tokens', 'Cy']]]],
  ['a spacer column of an email spanning 4 rows, 2 copied', { text: '\tYour code\t8812\nValid until\tFriday', html: `<meta charset='utf-8'><table width="600" cellpadding="0" cellspacing="0">${tr(td('&nbsp;', 'width="20" rowspan="4"'), td('Your code'), td('8812')) + tr(td('Valid until'), td('Friday'))}</table>` }, [[['1x2', 'Your code', '8812'], ['Valid until', 'Friday']]]],
  ['a row that still lists a cell for a slot a merge covers', { text: 'Web\tLogin\tAna\nWeb\tSearch\tBo\nAPI\tTokens\tCy', html: `<table border="1">${tr(td('Web', 'rowspan="2"'), td('Login'), td('Ana')) + tr(td('Web'), td('Search'), td('Bo')) + tr(td('API'), td('Tokens'), td('Cy'))}</table>` }, [[['Web 1x2', 'Login', 'Ana', ''], ['Web', 'Search', 'Bo'], ['API', 'Tokens', 'Cy', '']]]],
  ['a span written colspan="100%"', { text: 'Release notes\n1.2\tfixes\n1.3\tsearch', html: `<table border="1">${tr(td('Release notes', 'colspan="100%"')) + tr(td('1.2'), td('fixes')) + tr(td('1.3'), td('search'))}</table>` }, [[['Release notes 2x1'], ['1.2', 'fixes'], ['1.3', 'search']]]],
  ['colspan=""', { text: 'Total\t12\na\t1\nb\t2', html: `<table>${tr(td('Total', 'colspan=""'), td('12')) + tr(td('a'), td('1')) + tr(td('b'), td('2'))}</table>` }, [[['Total', '12'], ['a', '1'], ['b', '2']]]],
  ['rowspan=" 2"', { text: 'Web\tLogin\nSearch\nAPI\tTokens', html: `<table>${tr(td('Web', 'rowspan=" 2"'), td('Login')) + tr(td('Search')) + tr(td('API'), td('Tokens'))}</table>` }, [[['Web 1x2', 'Login'], ['Search'], ['API', 'Tokens']]]],
  ['rowspan="0", to the end of its body', { text: 'Web\tLogin\nSearch\nBilling', html: `<table><tbody>${tr(td('Web', 'rowspan="0"'), td('Login')) + tr(td('Search')) + tr(td('Billing'))}</tbody></table>` }, [[['Web 1x3', 'Login'], ['Search'], ['Billing']]]],
  ['colspan="-1"', { text: 'a\tb\nc\td\ne\tf', html: `<table>${tr(td('a', 'colspan="-1"'), td('b')) + tr(td('c'), td('d')) + tr(td('e'), td('f'))}</table>` }, [[['a', 'b'], ['c', 'd'], ['e', 'f']]]],
  ['colspan="2.5"', { text: 'a\nc\td\ne\tf', html: `<table>${tr(td('a', 'colspan="2.5"')) + tr(td('c'), td('d')) + tr(td('e'), td('f'))}</table>` }, [[['a 2x1'], ['c', 'd'], ['e', 'f']]]],
  ['a heading and text above a table whose last row keeps rowspan="3"', { text: 'Results\nPer city:\n2022\tLyon\n2023\tParis', html: `<meta charset='utf-8'><h2>Results</h2><p>Per city:</p><table>${tr(td('2022'), td('Lyon')) + tr(td('2023', 'rowspan="3"'), td('Paris'))}</table>` }, ['Results', 'Per city:', [['2022', 'Lyon'], ['2023', 'Paris']]]],
  ['Markdown holding such a table as HTML', { markdown: true, text: `# Results\n\n<table>${tr(td('2022'), td('Lyon')) + tr(td('2023', 'rowspan="3"'), td('Paris'))}</table>\n\nend` }, ['Results', [['2022', 'Lyon'], ['2023', 'Paris']], 'end']],
  ['Markdown holding a table of colspan="-1"', { markdown: true, text: `# T\n\n<table>${tr(td('x', 'colspan="-1"'))}</table>\n\nend of it` }, ['T', [['x']], 'end of it']],
  ['rows below a merge whose first row was not copied', { text: 'Paris\t2\nNice\t5\n2024\tLille\t1', html: wiki(tr(td('Paris'), td('2')) + tr(td('Nice'), td('5')) + tr(td('2024'), td('Lille'), td('1'))) }, [[['Paris', '2', ''], ['Nice', '5', ''], ['2024', 'Lille', '1']]]],
  ['a caption, a header group and a footer row', { text: 'Limits per plan\nPlan\tSeats\nFree\t3\nTeam\t20\nAll\t23', html: `<meta charset='utf-8'><table><caption>Limits per plan</caption><thead>${tr(th('Plan'), th('Seats'))}</thead><tbody>${tr(td('Free'), td('3')) + tr(td('Team'), td('20'))}</tbody><tfoot>${tr(td('All'), td('23'))}</tfoot></table>` }, ['Limits per plan', [['Plan', 'Seats'], ['Free', '3'], ['Team', '20'], ['All', '23']]]],
  ['a footer row written before the body (HTML 4)', { text: 'Plan\tSeats\nAll\t23\nFree\t3', html: `<table><thead>${tr(th('Plan'), th('Seats'))}</thead><tfoot>${tr(td('All'), td('23'))}</tfoot><tbody>${tr(td('Free'), td('3'))}</tbody></table>` }, [[['Plan', 'Seats'], ['Free', '3'], ['All', '23']]]],
  ['an email laid out in tables around its item table', { text: 'Thanks for your order\nItem\tQty\tPrice\nPlan\t1\t€10\nTotal\t€10', html: `<meta charset='utf-8'><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center"><table width="600" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:20px">Thanks for your order</td></tr><tr><td>&nbsp;</td></tr><tr><td><table width="100%" cellpadding="4">${tr(th('Item', 'align="left"'), th('Qty'), th('Price', 'align="right"')) + tr(td('Plan'), td('1'), td('€10', 'align="right"')) + tr(td('Total', 'colspan="2" align="right"'), td('€10', 'align="right"'))}</table></td></tr></table></td></tr></table>` }, ['Thanks for your order', [['Item', 'Qty', 'Price'], ['Plan', '1', '€10'], ['Total 2x1', '€10']]]],
  ['a layout table alone, marked as presentation', { text: 'Hi Ana,\nOpen the order', html: `<table role="presentation" width="100%">${tr(td('<p>Hi Ana,</p>')) + tr(td('<a href="https://x.test/order">Open the order</a>'))}</table>` }, ['Hi Ana,', 'Open the order']],
  ['a title over 12 columns above rows of 3', { text: 'Hours per month\nAna\t12\t10\nBo\t7\t9\nCy\t3\t4', html: `<meta charset='utf-8'><table>${tr(th('Hours per month', 'colspan="12"')) + tr(td('Ana'), td('12'), td('10')) + tr(td('Bo'), td('7'), td('9')) + tr(td('Cy'), td('3'), td('4'))}</table>` }, [[['Hours per month 3x1'], ['Ana', '12', '10'], ['Bo', '7', '9'], ['Cy', '3', '4']]]],
  ['a Mailchimp email: tables in tables without a role, its text in the innermost', { text: 'Hello\nFirst paragraph with a link.', html: mailchimp('') }, ['Hello', 'First paragraph with a link.']],
  ['an Outlook mail: one table of one column, paragraphs in its cells', { text: 'Weekly update\nThe launch moved to Friday.\nPlease review the plan.\nAna Lee, Product', html: `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><div class=WordSection1><table class=MsoNormalTable border=0 cellspacing=0 cellpadding=0 width="100%" style='width:100.0%'><tr><td style='padding:15pt'><p class=MsoNormal><b>Weekly update</b><o:p></o:p></p><p class=MsoNormal>The launch moved to Friday.<o:p></o:p></p><p class=MsoNormal>Please review the plan.<o:p></o:p></p></td></tr><tr><td><p class=MsoNormal>Ana Lee, Product<o:p></o:p></p></td></tr></table></div></body></html>` }, ['Weekly update', 'The launch moved to Friday.', 'Please review the plan.', 'Ana Lee, Product']],
  ['a newsletter in one table of one column, a heading and a list in its cells', { text: 'Release 2.4\nWhat is new:\nSearch\nExports\nSee you next month.', html: `<table width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><h1>Release 2.4</h1><p>What is new:</p><ul><li>Search</li><li>Exports</li></ul></td></tr><tr><td><p>See you next month.</p></td></tr></table>` }, ['Release 2.4', 'What is new:', 'Search', 'Exports', 'See you next month.']],
  ['a data table holding a small table in one cell (Wikipedia)', { text: 'Year\tTeam\tScore\n2022\tLyon\t3\n2023\tParis\tflag\t2\n2024\tNice\t5', html: `<table class="wikitable">${tr(th('Year'), th('Team'), th('Score')) + tr(td('2022'), td('Lyon'), td('3')) + tr(td('2023'), td(`<table>${tr(td('Paris'), td('flag'))}</table>`), td('2')) + tr(td('2024'), td('Nice'), td('5'))}</table>` }, [[['Year', 'Team', 'Score'], ['2022', 'Lyon', '3'], ['2023', 'Paris flag', '2'], ['2024', 'Nice', '5']]]],
  ['a Confluence Server table holding a table of ports in one cell', { text: 'Service\tOwner\tPorts\nAPI\tAna\t80\thttp\n443\thttps\nWeb\tBo\t8080', html: `<meta charset='utf-8'><div class="table-wrap"><table class="confluenceTable"><tbody>${tr(th('Service'), th('Owner'), th('Ports')) + tr(td('API'), td('Ana'), td(`<div class="table-wrap"><table class="confluenceTable"><tbody>${tr(td('80'), td('http')) + tr(td('443'), td('https'))}</tbody></table></div>`)) + tr(td('Web'), td('Bo'), td('8080'))}</tbody></table></div>` }, [[['Service', 'Owner', 'Ports'], ['API', 'Ana', '80 http\n443 https'], ['Web', 'Bo', '8080']]]],
  ['two captions', { text: 'A\nB\n1\t2\n3\t4', html: `<table><caption>A</caption><caption>B</caption>${tr(td('1'), td('2')) + tr(td('3'), td('4'))}</table>` }, ['A', 'B', [['1', '2'], ['3', '4']]]],
  ['a first row spanning 400 columns, then 30 rows of one cell (618 B the editor filled to 12,001 cells)', { text: tableText([['Q'], ...Array.from({ length: 30 }, () => ['i'])]), html: `<table>${tr(td('Q', 'colspan="400"'))}${tr(td('i')).repeat(30)}</table>` }, [[['Q'], ...Array.from({ length: 30 }, () => ['i'])]]],
];

const markdownOf = ({ text, html, markdown }: Shape) =>
  markdown ? text : `# Report\n\n${new DOMParser().parseFromString(html ?? '', 'text/html').body.innerHTML}\n`;

describe('a pasted table the editor cannot build as it was written, built as the browser lays it out', () => {
  beforeEach(() => {
    uploadAttachmentFiles.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  const pasteFailures = () => vi.mocked(console.error).mock.calls.filter(([message]) => String(message).startsWith('Paste failed'));

  // BlockNote threw while it converted these, out of the paste listener: nothing went in and nothing said so. The others
  // went in one cell holding the email's words run together, a caption as a row, a short row filled at its start, or
  // filled out cell by cell to a span's width.
  it.each(shapes)('inline: %s', (_name, shape, expected) => {
    const editor = createPastingEditor(40);
    const uncaught = paste(editor, shape.text, shape.html);
    expect([shown(editor.document), uncaught, pasteFailures()]).toEqual([expected, [], []]);
  });

  // Its stored document held nothing for the file while it uploaded, and a failed upload left nothing of the paste
  it.each(shapes)('past the line limit, in the stored document and after a failed upload: %s', async (_name, shape, expected) => {
    const refusals: (() => void)[] = [];
    uploadAttachmentFiles.mockImplementation(() => new Promise((_, reject) => refusals.push(() => reject(new Error('refused')))));
    const editor = createPastingEditor(1);
    const uncaught = paste(editor, shape.text, shape.html);
    expect([editor.document.filter(isMediaBlock).length, uncaught, pasteFailures()]).toEqual([1, [], []]);
    expect(shown(settledDocument(editor))).toEqual(expected);

    for (const refuse of refusals) refuse();
    await vi.waitFor(() => expect(editor.document.filter(isMediaBlock)).toEqual([]));
    expect(shown(editor.document)).toEqual(expected);
  });

  // "Put in" of a Markdown file holding the table said "Too large to put in", or put the whole file in as a code block
  it.each(shapes)('put in from a Markdown file: %s', (_name, shape, expected) => {
    const editor = createPastingEditor(40);
    editor.replaceBlocks(editor.document, [{ type: 'file', props: { name: 'Report.md', url: 'id' } }]);
    const blocks = blocksForText(editor, { type: 'markdown' }, markdownOf(shape));
    expect(!!blocks && changeWithinLimit(editor, [replaceBlock(editor.document[0].id, blocks)])).toBe(true);
    expect(shown(editor.document)).toEqual(shape.markdown ? expected : ['Report', ...expected]);
  });

  // BlockNote's own paste takes the Markdown of a clipboard that also holds HTML; the repaired route took the HTML
  it('must not take the HTML of a clipboard that also holds Markdown, whatever its table needs', () => {
    const editor = createPastingEditor(40);
    const html = wiki(tr(td('2022'), td('Lyon')) + tr(td('2023', 'rowspan="3"'), td('Paris')));
    paste(editor, '2022\tLyon\n2023\tParis', html, { 'text/markdown': '# From Markdown\n\nend' });
    expect([shown(editor.document), pasteFailures()]).toEqual([['From Markdown', 'end'], []]);
  });

  // 24 KB of a row of 1,001 cells each spanning 1,000 columns passed the layout's budget and came back as pasted: the editor
  // filled it to 1,001,000 columns
  it('must not hand the editor a table past the layout budget with its spans: its cells go in as listed', () => {
    const repaired = new DOMParser().parseFromString(
      repairTables(`<table>${tr(td('x', 'colspan="1000"').repeat(1001))}${tr(td('y'))}</table>`),
      'text/html',
    );
    expect([[...repaired.querySelectorAll('tr')].map((row) => row.cells.length), repaired.querySelectorAll('[colspan], [rowspan]').length]).toEqual([
      [1001, 1001],
      0,
    ]);
  });
});

describe("a picture in an email's layout", () => {
  // The picture went with the table it was laid out in, and no line named it
  it('must not drop it: it becomes the line that names it, as a picture of another site does, and nothing fetches it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    await act(async () => root.render(createElement(BlockNote, { id: 'doc', updateData: () => {}, media, pastedTextMaxLines: 40 })));
    type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: Editor } } } };
    const editor = container.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as Editor;
    await act(async () => editor.setTextCursorPosition(editor.document[editor.document.length - 1], 'end'));
    fetched.length = 0;
    const picture = '<img alt="Banner" src="https://outside.test/banner.png" width="564">';
    await act(async () => void paste(editor, 'Hello\nFirst paragraph with a link.', mailchimp(picture)));

    expect([shown(editor.document), fetched]).toEqual([['Hello', 'First paragraph with a link.', 'Banner'], []]);
    await act(async () => root.unmount());
  });
});
