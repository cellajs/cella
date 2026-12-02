// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core';
import { yXmlFragmentToBlocks } from '@blocknote/core/yjs';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Attachment } from 'sdk';
import { generateId } from 'shared/utils/entity-id';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { applyUpdate, Doc, type XmlFragment } from 'yjs';
import type { CustomBlockNoteEditor as Editor } from '~/modules/common/blocknote/types';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const uploadAttachmentFiles = vi.fn();
vi.mock('~/modules/attachment/helpers/upload-file', () => ({ uploadAttachmentFiles: (files: File[]) => uploadAttachmentFiles(files) }));
const toastError = vi.fn();
vi.mock('~/modules/common/toaster/toaster', () => ({
  toaster: { error: (...args: unknown[]) => toastError(...args), warning: vi.fn(), info: vi.fn(), close: vi.fn() },
}));
const discardAttachments = vi.fn();
vi.mock('~/modules/attachment/helpers/persist-attachments', () => ({ discardAttachments: (...args: unknown[]) => discardAttachments(...args) }));
// A text shows its key and the values it was given
vi.mock('i18next', () => {
  const t = (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key);
  return { default: { t }, t };
});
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
// jsdom never loads an image: `readFileFacts` of a picture would wait for ever, and the upload's end with it
vi.stubGlobal(
  'Image',
  class {
    onload: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(_value: string) {
      setTimeout(() => {
        this.naturalWidth = 40;
        this.naturalHeight = 30;
        this.onload?.();
      }, 0);
    }
  },
);

const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { addFileBlocks, insertFiles, writeFileBlocks } = await import('~/modules/common/blocknote/custom-file-panel/file-insertion');
const { fileGroupSelection } = await import('~/modules/common/blocknote/custom-elements/media/file-group-extension');
const { isMediaBlock } = await import('~/modules/common/blocknote/types');
const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { userStore } = await import('~/modules/user/user-store');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type AnyBlock = { id: string; type: string; children: AnyBlock[]; props?: Record<string, unknown> };
type View = HTMLElement & { editor: { schema: { cached: { blockNoteEditor: Editor } } } };

const organizationId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const persist = vi.fn(async (_rows: Attachment[]) => {});
const openEntity = vi.fn();
const media = { organizationId, tenantId: 'tenant-1', upload: { mediaMode: 'private-attachment' as const, persist, openEntity } };
const label = '“Login fails on Safari”';

let rowCounter = 0;
/** Uploads that wait until the test refuses or releases them; a release answers a row per file. */
const heldUploads = () => {
  const held: { refuse: () => void; release: () => Attachment[] }[] = [];
  uploadAttachmentFiles.mockImplementation(
    (files: File[]) =>
      new Promise((resolve, reject) => {
        held.push({
          refuse: () => reject(new Error('refused')),
          release: () => {
            const rows = files.map(
              (file) =>
                ({
                  id: `0199a1b2-c3d4-7e5f-8a6b-${String(++rowCounter).padStart(12, '0')}`,
                  name: file.name,
                  filename: file.name,
                  contentType: file.type,
                  size: file.size,
                  keys: { original: `${organizationId}/user/${file.name}` },
                  publicBucket: false,
                }) as Attachment,
            );
            resolve(rows);
            return rows;
          },
        });
      }),
  );
  return held;
};

/** The holds an upload took on its document, as the connection hands them out: `fragment` answers what the document holds then. */
const holds: { blockIds: string[]; released: boolean }[] = [];
const holdOf =
  (fragment: () => XmlFragment | null, connection: { saves?: () => boolean; deleted?: () => boolean } = {}) =>
  (blockIds: string[]) => {
    const hold = { blockIds, released: false };
    holds.push(hold);
    return {
      fragment: async () => fragment(),
      fragmentNow: fragment,
      saves: connection.saves ?? (() => true),
      deleted: connection.deleted ?? (() => false),
      label: () => label,
      release: () => {
        hold.released = true;
      },
    };
  };

const png = (name: string) => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, { type: 'image/png' });
const code = ['export const a: number = 1;', 'export const b: number = 2;', 'export const c: number = 3;'].join('\n');

const pasteFiles = (editor: Editor, files: File[]) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { types: ['Files'], files, getData: () => '' } });
  editor.prosemirrorView?.dom.dispatchEvent(event);
};
const pasteText = (editor: Editor, text: string) => {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { types: ['text/plain'], files: [], getData: (type: string) => (type === 'text/plain' ? text : '') },
  });
  editor.prosemirrorView?.dom.dispatchEvent(event);
};

const mediaIn = (blocks: AnyBlock[]): AnyBlock[] =>
  blocks.flatMap((block) => [...(isMediaBlock(block as never) ? [block] : []), ...mediaIn(block.children)]);
const references = (blocks: AnyBlock[]) => mediaIn(blocks).map((block) => [block.props?.name, block.props?.attachmentId || '']);

/** Two documents synced both ways, as two devices are through the relay. */
const syncedDocs = () => {
  const mine = new Doc();
  const theirs = new Doc();
  mine.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && applyUpdate(theirs, update, 'remote'));
  theirs.on('update', (update: Uint8Array, origin: unknown) => origin !== 'remote' && applyUpdate(mine, update, 'remote'));
  return { mine, theirs };
};

const roots: Root[] = [];
interface MountOptions {
  holdDocument?: ReturnType<typeof holdOf>;
  awareness?: Awareness;
  user?: string;
  presenceLive?: boolean;
}
/** The app's editor of a collaborative description, as its host mounts it: the upload's end may hold its document. */
const mount = async (doc: Doc, options: MountOptions = {}) => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  roots.push(root);
  const fragment = doc.getXmlFragment('document-store');
  const awareness = options.awareness ?? new Awareness(doc);
  const render = ({ presenceLive = true }: Pick<MountOptions, 'presenceLive'> = {}) => {
    const collaboration = {
      provider: { awareness },
      fragment,
      user: { name: options.user ?? 'Ana Smith', color: '#000000' },
      holdDocument: options.holdDocument,
      presenceLive,
    };
    return act(async () => root.render(createElement(BlockNote, { id: 'doc', updateData: () => {}, media, pastedTextMaxLines: 2, collaboration })));
  };
  await render(options);
  const editor = container.querySelector<View>('.ProseMirror')?.editor.schema.cached.blockNoteEditor as Editor;
  return { editor, root, container, fragment, rerender: render, unmount: () => act(async () => root.unmount()) };
};

/** An editor holding a paragraph and the empty line the caret is on. */
const mountWithCaret = async (...args: Parameters<typeof mount>) => {
  const mounted = await mount(...args);
  const { editor } = mounted;
  await act(async () => editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'intro' }, { type: 'paragraph' }]));
  await act(async () => editor.setTextCursorPosition(editor.document[1], 'start'));
  return mounted;
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  uploadAttachmentFiles.mockReset();
  toastError.mockReset();
  discardAttachments.mockReset();
  persist.mockClear();
  openEntity.mockReset();
  holds.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
  });
});

describe('an upload whose card closed before it ended', () => {
  it("must not leave a file without its reference: the end writes it into the document it held, which a colleague's open editor shows", async () => {
    const { mine, theirs } = syncedDocs();
    const held = heldUploads();
    const me = await mountWithCaret(mine, { holdDocument: holdOf(() => mine.getXmlFragment('document-store')) });
    await act(async () => pasteFiles(me.editor, [png('one.png'), png('two.png')]));
    const blockIds = mediaIn(me.editor.document as AnyBlock[]).map((block) => block.id);
    await me.unmount();

    // The colleague adds a heading above the files while they upload
    const colleague = await mount(theirs, { user: 'Ben Jansen' });
    await act(async () => colleague.editor.insertBlocks([{ type: 'heading', content: 'Added meanwhile' }], colleague.editor.document[0], 'before'));
    const rows = held[0].release();
    await settle();

    expect(references(colleague.editor.document as AnyBlock[])).toEqual([
      ['one.png', rows[0].id],
      ['two.png', rows[1].id],
    ]);
    expect(references(yXmlFragmentToBlocks(colleague.editor, mine.getXmlFragment('document-store')) as AnyBlock[])).toEqual(
      references(colleague.editor.document as AnyBlock[]),
    );
    expect(holds).toEqual([{ blockIds, released: true }]);
    expect([toastError.mock.calls.length, discardAttachments.mock.calls.length]).toEqual([0, 0]);
  });

  it('must not keep a row no block takes: a file this tab took out during its upload has its row deleted at once, with no toast', async () => {
    const doc = new Doc();
    const held = heldUploads();
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => doc.getXmlFragment('document-store')) });
    await act(async () => pasteFiles(me.editor, [png('kept.png'), png('removed.png')]));
    await act(async () => me.editor.removeBlocks([mediaIn(me.editor.document as AnyBlock[])[1].id]));
    const rows = held[0].release();
    await settle();

    expect(references(me.editor.document as AnyBlock[])).toEqual([['kept.png', rows[0].id]]);
    expect(discardAttachments.mock.calls).toEqual([[[expect.objectContaining({ id: rows[1].id })], { tenantId: 'tenant-1', organizationId }]]);
    expect(toastError).not.toHaveBeenCalled();
  });

  // A colleague who saw no claim (the uploader on HTTP, or reconnecting after a relay restart) removed a file still uploading: it was deleted and nobody was told
  it('must not delete a file another client took out while it uploaded without telling: a toast names it, and Put back puts it at the end', async () => {
    const { mine, theirs } = syncedDocs();
    const held = heldUploads();
    const me = await mountWithCaret(mine, { holdDocument: holdOf(() => mine.getXmlFragment('document-store')) });
    await act(async () => pasteFiles(me.editor, [png('kept.png'), png('removed.png')]));
    await me.unmount();

    const colleague = await mount(theirs, { user: 'Ben Jansen' });
    await act(async () => colleague.editor.removeBlocks([mediaIn(colleague.editor.document as AnyBlock[])[1].id]));
    const rows = held[0].release();
    await settle();

    expect(toastError.mock.calls.map(([text]) => text)).toEqual([`c:upload_removed.text ${JSON.stringify({ file: 'removed.png', name: label })}`]);
    const [[, options]] = toastError.mock.calls;
    expect([options.actionProps.children, discardAttachments.mock.calls.length, holds[0].released]).toEqual(['c:put_back', 0, false]);
    await act(async () => options.actionProps.onClick());
    await settle();
    await act(async () => options.onClose());
    expect(references(colleague.editor.document as AnyBlock[])).toEqual([
      ['kept.png', rows[0].id],
      ['removed.png', rows[1].id],
    ]);
    expect([discardAttachments.mock.calls.length, holds[0].released]).toEqual([0, true]);
  });

  it('must not keep the row of a file taken out elsewhere and not put back: it goes once the toast closes', async () => {
    const { mine, theirs } = syncedDocs();
    const held = heldUploads();
    // The uploader's card stays open: its end goes through its editor
    const me = await mountWithCaret(mine, { holdDocument: holdOf(() => mine.getXmlFragment('document-store')) });
    await act(async () => pasteFiles(me.editor, [png('removed.png')]));
    const colleague = await mount(theirs, { user: 'Ben Jansen' });
    await act(async () => colleague.editor.removeBlocks([mediaIn(colleague.editor.document as AnyBlock[])[0].id]));
    const rows = held[0].release();
    await settle();

    const [[text, options]] = toastError.mock.calls;
    expect(text).toBe(`c:upload_removed.text ${JSON.stringify({ file: 'removed.png', name: label })}`);
    await act(async () => options.onClose());
    expect(discardAttachments.mock.calls.map(([discarded]) => discarded.map((row: Attachment) => row.id))).toEqual([rows.map((row) => row.id)]);
    expect([holds[0].released, mediaIn(me.editor.document as AnyBlock[])]).toEqual([true, []]);
  });

  it('must not drop a file whose upload failed without a word: its block goes, and a toast names the file and the task and opens it', async () => {
    const doc = new Doc();
    const held = heldUploads();
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => doc.getXmlFragment('document-store')) });
    await act(async () => pasteFiles(me.editor, [png('shot.png')]));
    await me.unmount();
    held[0].refuse();
    await settle();

    expect(mediaIn(yXmlFragmentToBlocks(me.editor, doc.getXmlFragment('document-store')) as AnyBlock[])).toEqual([]);
    expect(toastError.mock.calls.map(([text]) => text)).toEqual([`c:upload_lost.text ${JSON.stringify({ file: 'shot.png', name: label })}`]);
    const [[, options]] = toastError.mock.calls;
    options.actionProps.onClick();
    expect(openEntity).toHaveBeenCalledOnce();
  });

  it('must not write into a document that can no longer be saved: the file is named as lost and its row deleted', async () => {
    const doc = new Doc();
    const held = heldUploads();
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => null) });
    await act(async () => pasteFiles(me.editor, [png('one.png'), png('two.png')]));
    await me.unmount();
    const rows = held[0].release();
    await settle();

    expect(toastError.mock.calls.map(([text]) => text)).toEqual([`c:upload_lost_counted.text ${JSON.stringify({ count: 2, name: label })}`]);
    expect(discardAttachments.mock.calls.map(([discarded]) => discarded.map((row: Attachment) => row.id))).toEqual([rows.map((row) => row.id)]);
  });

  // The PR's behaviour, kept: pasted content goes in as text when the card goes, and nothing about its upload is lost then
  it.each(['refused', 'released'] as const)('must not toast about a paste put in as text as its card closed, its upload %s', async (end) => {
    const doc = new Doc();
    const held = heldUploads();
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => doc.getXmlFragment('document-store')) });
    await act(async () => pasteText(me.editor, code));
    expect(references(me.editor.document as AnyBlock[])).toEqual([['a.ts', '']]);
    await me.unmount();
    if (end === 'refused') held[0].refuse();
    const rows = end === 'released' ? held[0].release() : [];
    await settle();

    const stored = yXmlFragmentToBlocks(me.editor, doc.getXmlFragment('document-store')) as AnyBlock[];
    expect([stored.map((block) => block.type), mediaIn(stored)]).toEqual([['paragraph', 'codeBlock', 'paragraph'], []]);
    expect(toastError).not.toHaveBeenCalled();
    expect(discardAttachments.mock.calls.map(([discarded]) => discarded.map((row: Attachment) => row.id))).toEqual(
      end === 'released' ? [rows.map((row) => row.id)] : [],
    );
  });

  it('must not toast when a failed paste goes in as text in an open card: nothing was lost', async () => {
    const doc = new Doc();
    const held = heldUploads();
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => doc.getXmlFragment('document-store')) });
    await act(async () => pasteText(me.editor, code));
    held[0].refuse();
    await settle();

    expect(me.editor.document.map((block) => block.type)).toEqual(['paragraph', 'codeBlock', 'paragraph']);
    expect(toastError).not.toHaveBeenCalled();
  });

  // A token that ran out leaves the editor mounted and read-only: what it took in could never be saved
  it('must not keep a file in a document that can no longer be saved while its editor stays: it is named as lost and its row deleted', async () => {
    const doc = new Doc();
    const held = heldUploads();
    let saves = true;
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => doc.getXmlFragment('document-store'), { saves: () => saves }) });
    await act(async () => pasteFiles(me.editor, [png('stopped.png')]));
    saves = false;
    const rows = held[0].release();
    await settle();

    expect(toastError.mock.calls.map(([text]) => text)).toEqual([`c:upload_lost.text ${JSON.stringify({ file: 'stopped.png', name: label })}`]);
    expect(discardAttachments.mock.calls.map(([discarded]) => discarded.map((row: Attachment) => row.id))).toEqual([rows.map((row) => row.id)]);
  });

  it('must not offer to open a task deleted during the upload', async () => {
    const doc = new Doc();
    const held = heldUploads();
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => null, { saves: () => false, deleted: () => true }) });
    await act(async () => pasteFiles(me.editor, [png('gone.png')]));
    await me.unmount();
    held[0].refuse();
    await settle();

    expect(toastError.mock.calls).toEqual([[`c:upload_lost.text ${JSON.stringify({ file: 'gone.png', name: label })}`, undefined]]);
  });

  it('must not let a reload or a closed tab end an upload unasked: the browser asks while one runs', async () => {
    const doc = new Doc();
    const held = heldUploads();
    const unloadAsks = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const me = await mountWithCaret(doc, { holdDocument: holdOf(() => doc.getXmlFragment('document-store')) });
    expect(unloadAsks()).toBe(false);
    await act(async () => void insertFiles(me.editor, [png('one.png')], media));
    await act(async () => void insertFiles(me.editor, [png('two.png')], media));
    expect(unloadAsks()).toBe(true);
    held[0].refuse();
    await settle();
    expect(unloadAsks()).toBe(true);
    held[1].release();
    await settle();
    expect(unloadAsks()).toBe(false);
  });
});

describe('a file block without its file, in an editor', () => {
  const lostImage = { type: 'image' as const, props: { name: 'shot.png', mimeType: 'image/png', size: 412_000 } };
  // A lone file uploading elsewhere shows as the tile it becomes; one nobody uploads any more is a row
  const texts = (container: HTMLElement) =>
    [...container.querySelectorAll('.bn-file-block-content-wrapper, .bn-file-tile')].map((block) => block.textContent);
  const unfinished = (container: HTMLElement) => texts(container).map((text) => !!text?.includes('c:upload_not_finished.text'));
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
  /** Another client's presence, as the relay passes it on. */
  const peer = (awareness: Awareness, state: Record<string, unknown> | null) => {
    const other = new Awareness(new Doc());
    other.setLocalState(state);
    applyAwarenessUpdate(awareness, encodeAwarenessUpdate(other, [other.clientID]), 'remote');
    return (next: Record<string, unknown> | null) => {
      other.setLocalState(next);
      applyAwarenessUpdate(awareness, encodeAwarenessUpdate(other, [other.clientID]), 'remote');
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    userStore.setState({ user: { id: 'user-ana', name: 'Ana Smith' } as never });
    onTestFinished(() => {
      vi.useRealTimers();
      userStore.setState({ user: null });
    });
  });

  // A colleague on HTTP or between sockets hears no presence: one of them removed a file still uploading, and it was gone
  it('must not say an upload did not finish before presence could tell: a neutral row until presence is live and nobody claimed it for 5 s', async () => {
    const doc = new Doc();
    const { editor, container, rerender } = await mount(doc, { presenceLive: false });
    const sizeless = { type: 'image' as const, props: { name: 'outside picture', mimeType: 'image/png' } };
    await act(async () => editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'intro' }, lostImage, sizeless, { type: 'file' }]));
    const [lost, outside, empty] = [...container.querySelectorAll('.bn-file-block-content-wrapper')];

    await wait(10_000);
    expect([lost.textContent, lost.querySelectorAll('button').length]).toEqual(['shot.pngc:image · 402 KB', 0]);
    // No upload made these: a picture whose outside address was blanked keeps its alt text as name, a slash item's block has none
    expect([outside, empty].map((block) => !!block.querySelector('.bn-add-file-button'))).toEqual([true, true]);

    await rerender({ presenceLive: true });
    await wait(4_900);
    expect(unfinished(container)[0]).toBe(false);
    await wait(200);
    const [row] = container.querySelectorAll('.bn-file-block-content-wrapper');
    expect(row.textContent).toContain('c:upload_not_finished.text');
    expect([...row.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['c:upload_again', 'c:remove']);

    await act(async () => row.querySelectorAll('button')[1].click());
    expect(editor.document.map((block) => block.type)).toEqual(['paragraph', 'image', 'file']);
  });

  it("must not say an upload did not finish while it runs elsewhere, nor for 5 s after its claim went: another editor of this tab, this user's other device, a colleague", async () => {
    const doc = new Doc();
    const awareness = new Awareness(doc);
    const { editor, container } = await mount(doc, { awareness });
    // Lines between them: files uploading side by side show as a group of tiles
    const named = (name: string) => ({ ...lostImage, props: { ...lostImage.props, name } });
    await act(async () =>
      editor.replaceBlocks(editor.document, [
        named('theirs.png'),
        { type: 'paragraph' },
        named('tab.png'),
        { type: 'paragraph' },
        named('device.png'),
      ]),
    );
    const [theirsId, , tabId, , deviceId] = editor.document.map((block) => block.id);

    const colleague = peer(awareness, { user: { name: 'Ben Jansen', color: '#123456' }, uploads: { by: 'user-ben', blocks: [theirsId] } });
    peer(awareness, { user: { name: 'Ana Smith', color: '#654321' }, uploads: { by: 'user-ana', blocks: [deviceId] } });
    await act(async () => awareness.setLocalStateField('uploads', { by: 'user-ana', blocks: [tabId] }));
    await wait(10_000);
    expect(texts(container)).toEqual([
      `c:uploading_on_device ${JSON.stringify({ name: 'Ben' })}theirs`,
      'tab',
      'c:uploading_on_your_other_devicedevice',
    ]);
    expect(container.querySelectorAll('.bn-file-tile [data-slot="spinner"]').length).toBe(3);

    // The colleague's tab closed: its presence went, and the upload with it
    await act(async () => colleague(null));
    await wait(4_900);
    expect(unfinished(container)).toEqual([false, false, false]);
    await wait(200);
    expect(unfinished(container)).toEqual([true, false, false]);
  });

  it('must not count a block a client left off its list as unfinished: past 40 files it says there are more than it lists', async () => {
    const doc = new Doc();
    const awareness = new Awareness(doc);
    const { editor, container } = await mount(doc, { awareness });
    await act(async () => editor.replaceBlocks(editor.document, [lostImage]));
    const forty = Array.from({ length: 40 }, (_, index) => `block-${index}`);
    peer(awareness, { user: { name: 'Ben Jansen', color: '#123456' }, uploads: { by: 'user-ben', blocks: forty, more: true } });
    await wait(10_000);
    expect(unfinished(container)).toEqual([false]);
  });

  // Presence is any member's input: a "more" on a short list would hide every unfinished upload for good
  it('must not let a client hide every unfinished upload: "more" counts only from a list as long as a claim carries', async () => {
    const doc = new Doc();
    const awareness = new Awareness(doc);
    const { editor, container } = await mount(doc, { awareness });
    await act(async () => editor.replaceBlocks(editor.document, [lostImage]));
    peer(awareness, { user: { name: 'Mallory Doe', color: '#123456' }, uploads: { by: 'user-mallory', blocks: ['block-0'], more: true } });
    await wait(10_000);
    expect(unfinished(container)).toEqual([true]);
  });

  // An uploader on HTTP, or reconnecting, claims nothing a colleague can see: Remove there deleted a file that was still uploading
  it('must not offer to remove a block an upload may still fill: never claimed here, it waits until 6 min after its paste; one whose claim went waits 5 s', async () => {
    const doc = new Doc();
    const awareness = new Awareness(doc);
    const { editor, container } = await mount(doc, { awareness });
    const pasted = () => ({ ...lostImage, id: generateId() });
    await act(async () => editor.replaceBlocks(editor.document, [pasted(), { type: 'paragraph' }, pasted()]));
    const [, , claimedId] = editor.document.map((block) => block.id);
    const colleague = peer(awareness, { user: { name: 'Ben Jansen', color: '#123456' }, uploads: { by: 'user-ben', blocks: [claimedId] } });
    await wait(1_000);
    await act(async () => colleague(null));

    await wait(5_200);
    expect(unfinished(container)).toEqual([false, true]);
    await wait(6 * 60_000 - 20_000);
    expect(unfinished(container)).toEqual([false, true]);
    await wait(20_000);
    expect(unfinished(container)).toEqual([true, true]);
  });

  // Any member can put any id in their presence; a stale claim outlives its upload by one presence round
  it('must not hide a file that is there behind a claim on it', async () => {
    const doc = new Doc();
    const awareness = new Awareness(doc);
    const { editor, container } = await mount(doc, { awareness });
    const filled = { ...lostImage, props: { ...lostImage.props, url: 'https://files.test/shot.png' } };
    await act(async () => editor.replaceBlocks(editor.document, [filled]));
    peer(awareness, { user: { name: 'Mallory Doe', color: '#123456' }, uploads: { by: 'user-mallory', blocks: [editor.document[0].id] } });
    await wait(1_000);
    expect([container.querySelectorAll('[data-slot="spinner"]').length, container.textContent?.includes('c:uploading_on_device')]).toEqual([
      0,
      false,
    ]);
  });
});

describe('a block that takes another file', () => {
  it("must not keep the old file's preview: Upload again of a PDF over a lost notes.md and an image", () => {
    const editor = BlockNoteEditor.create({ schema: customSchema, _headless: true });
    editor.replaceBlocks(editor.document, [
      { type: 'file', props: { name: 'notes.md', mimeType: 'text/markdown', size: 812, excerpt: '# Notes' } },
      { type: 'image', props: { name: 'shot.png', mimeType: 'image/png', size: 412_000, width: 800, height: 600, attachmentId: 'old-row' } },
    ]);
    const [notes, image] = editor.document;
    const pdf = { name: 'contract.pdf', url: 'new-row', attachmentId: 'new-row', mimeType: 'application/pdf', size: 2048 };
    writeFileBlocks(editor, [pdf], notes.id);
    writeFileBlocks(editor, [{ name: 'public.pdf', url: 'org/user/public.pdf', mimeType: 'application/pdf' }], image.id);

    const facts = editor.document.map(({ props }) => {
      const { excerpt, width, height, attachmentId, size } = props as Record<string, unknown>;
      return { excerpt, width, height, attachmentId, size };
    });
    expect(facts).toEqual([
      { excerpt: '', width: 0, height: 0, attachmentId: 'new-row', size: 2048 },
      { excerpt: '', width: 0, height: 0, attachmentId: '', size: 0 },
    ]);
  });
});

describe('the files an "Add files" press puts in', () => {
  it('must not leave a block behind: they go after the block it names, or in place of an empty paragraph, each its own type', () => {
    const editor = BlockNoteEditor.create({ schema: customSchema, _headless: true });
    editor.replaceBlocks(editor.document, [{ type: 'paragraph', content: 'intro' }, { type: 'paragraph' }]);
    const [intro, empty] = editor.document;
    addFileBlocks(editor, [{ name: 'shot.png', url: 'row-1', mimeType: 'image/png' }], intro.id);
    addFileBlocks(editor, [{ name: 'contract.pdf', url: 'row-2', mimeType: 'application/pdf' }], empty.id);

    expect(editor.document.map(({ id, type }) => (id === intro.id ? 'intro' : id === empty.id ? 'empty' : type))).toEqual(['intro', 'image', 'file']);
  });
});

describe("a file group's handle", () => {
  it('must drag every file of the group and nothing beside it', () => {
    const editor = BlockNoteEditor.create({ schema: customSchema, _headless: true });
    editor.replaceBlocks(editor.document, [
      { type: 'paragraph', content: 'before' },
      ...['a.pdf', 'b.pdf', 'c.pdf'].map((name) => ({ type: 'file' as const, props: { name, url: name } })),
      { type: 'paragraph', content: 'after' },
    ]);
    const blockIds = editor.document.slice(1, 4).map(({ id }) => id);
    const selection = fileGroupSelection(
      editor.transact((tr) => tr.doc),
      { blockIds },
    );
    const dragged: string[] = [];
    selection?.content().content.forEach((node) => {
      dragged.push(String(node.attrs.id));
    });

    // BlockNote's drag takes a whole selection only when it is its MultipleNodeSelection
    expect([selection?.toJSON().type, dragged]).toEqual(['multiple-node', blockIds]);
  });
});
