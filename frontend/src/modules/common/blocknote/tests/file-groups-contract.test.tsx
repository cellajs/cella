// @vitest-environment jsdom
import { BlockNoteEditor } from '@blocknote/core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
const signed = vi.fn(async (attachmentId: string) => `https://signed.example.test/${attachmentId}`);
vi.mock('~/modules/attachment/presign-batch', () => ({
  getPresignedUrlBatched: (attachmentId: string) => signed(attachmentId),
  PresignRejectedError: class extends Error {},
}));
vi.mock('~/modules/attachment/offline/storage-service', () => ({
  attachmentStorage: { getSharedBlobUrl: async () => null, createBlobUrlWithVariant: async () => null },
}));
vi.mock('~/modules/attachment/offline/download-service', () => ({ downloadService: { queueForDownload: vi.fn() } }));

const tenantId = 'tenant-1';
const organizationId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const rows = new Map<string, { id: string; tenantId: string; organizationId: string; contentType: string; keys: { original: string } }>();
vi.mock('~/modules/attachment/query', () => ({
  findAttachmentInCache: (id: string) => rows.get(id),
  fetchAttachment: async () => null,
  useAttachmentUpdateMutation: () => ({ mutate: vi.fn() }),
  useCachedAttachmentKey: () => null,
}));

const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { BlockNoteFullHtml } = await import('~/modules/common/blocknote/full-html');
const { customSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { fileGroupSelection } = await import('~/modules/common/blocknote/custom-elements/media/file-group-extension');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let counter = 0;
const media = (type: string, name: string, mimeType: string, size: Record<string, number> = {}) => {
  const id = `0199a1b2-c3d4-7e5f-8a6b-${String(++counter).padStart(12, '0')}`;
  rows.set(id, { id, tenantId, organizationId, contentType: mimeType, keys: { original: `${organizationId}/user-1/${name}` } });
  return { id: `block-${counter}`, type, props: { url: id, attachmentId: id, name, mimeType, size: 1000, ...size }, children: [] };
};
const paragraph = (id: string, children: unknown[] = []) => ({
  id,
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text: id, styles: {} }],
  children,
});
const png = (name: string) => media('image', name, 'image/png');

// Two groups (a pair, then ten with a landscape video and more than two rows hold), lone files, and every block that keeps its own row.
const document = JSON.stringify([
  paragraph('intro'),
  png('a.png'),
  media('file', 'b.pdf', 'application/pdf'),
  paragraph('between', [png('nested.png'), png('nested-2.png')]),
  media('video', 'c.mov', 'video/quicktime', { width: 1920, height: 1080 }),
  png('d.png'),
  media('file', 'e.zip', 'application/zip'),
  media('file', 'f.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  png('g.png'),
  png('h.png'),
  png('i.png'),
  png('j.png'),
  png('k.png'),
  png('l.png'),
  media('file', 'notes.md', 'text/markdown'),
  png('single.png'),
  media('audio', 'memo.mp3', 'audio/mpeg'),
  media('file', 'lone.pdf', 'application/pdf'),
  // An upload lost to a reload: a name and no file, which no tile is
  { id: 'lost', type: 'file', props: { url: '', name: 'lost.pdf', mimeType: 'application/pdf', size: 1000 }, children: [] },
  paragraph('end'),
]);
// The last of the ten: past two rows at every column count
const hiddenImageId = JSON.parse(document)[13].props.url;

const tileAttribute = /^data-(file-group|span-|row-end-|own-shape)/;

/** Each block's tile attributes by block id, and what follows each group: the editor's widget or the static placeholder. */
const groupMarks = (root: Element) => {
  const group = root.querySelector('.bn-editor > .bn-block-group, .bn-static-editor > .bn-block-group');
  return [...(group?.children ?? [])].map((child) =>
    child.hasAttribute('data-file-group-footer')
      ? `footer:${child.getAttribute('data-file-group-footer')}`
      : `${child.getAttribute('data-id')} ${[...child.attributes]
          .filter(({ name }) => tileAttribute.test(name))
          .map(({ name, value }) => `${name}=${value}`)
          .join(' ')}`.trim(),
  );
};

describe('file groups', () => {
  const containers: HTMLElement[] = [];
  const mount = async (element: React.ReactNode) => {
    const container = window.document.createElement('div');
    window.document.body.append(container);
    containers.push(container);
    const root = createRoot(container);
    await act(async () => root.render(element));
    return { container, root };
  };

  afterEach(() => {
    for (const container of containers.splice(0)) container.remove();
  });

  it('marks the same blocks in the editor and in the static render', async () => {
    const rendered = await mount(<BlockNoteFullHtml id="static" defaultValue={document} tenantId={tenantId} organizationId={organizationId} />);
    // The resolved pass replaces the first: wait for its signed URLs.
    await vi.waitFor(() => expect(rendered.container.querySelector('img[src^="https://signed.example.test/"]')).not.toBeNull());
    // Behind the "+N" tile nothing is signed or loaded
    expect(signed).not.toHaveBeenCalledWith(hiddenImageId);
    expect(rendered.container.querySelectorAll('[data-file-group-hidden-4] img[src], [data-file-group-hidden-4] video[src]')).toHaveLength(0);
    const editor = await mount(
      <BlockNote id="editor" defaultValue={document} updateData={() => {}} media={{ tenantId, organizationId }} trailingBlock={false} />,
    );

    const marks = groupMarks(editor.container);
    expect(marks).toEqual(groupMarks(rendered.container));
    // biome-ignore format: one block a line reads as the document
    expect(marks).toEqual([
      'intro',
      'block-1 data-file-group=block-1 data-span-2=1 data-span-3=1 data-span-4=1',
      'block-2 data-file-group=block-1 data-span-2=1 data-row-end-2= data-span-3=1 data-span-4=1',
      'footer:block-1',
      'between',
      'block-5 data-file-group=block-5 data-span-2=1 data-span-3=2 data-span-4=2',
      'block-6 data-file-group=block-5 data-span-2=1 data-row-end-2= data-span-3=1 data-row-end-3= data-span-4=1',
      'block-7 data-file-group=block-5 data-span-2=1 data-span-3=1 data-span-4=1 data-row-end-4=',
      'block-8 data-file-group=block-5 data-span-2=1 data-row-end-2= data-file-group-more-2=+6 data-span-3=1 data-span-4=1',
      'block-9 data-file-group=block-5 data-span-2=1 data-file-group-hidden-2= data-span-3=1 data-row-end-3= data-file-group-more-3=+5 data-span-4=1',
      'block-10 data-file-group=block-5 data-span-2=1 data-row-end-2= data-file-group-hidden-2= data-span-3=1 data-file-group-hidden-3= data-span-4=1',
      'block-11 data-file-group=block-5 data-span-2=1 data-file-group-hidden-2= data-span-3=1 data-file-group-hidden-3= data-span-4=1 data-row-end-4= data-file-group-more-4=+3',
      'block-12 data-file-group=block-5 data-span-2=1 data-row-end-2= data-file-group-hidden-2= data-span-3=1 data-row-end-3= data-file-group-hidden-3= data-span-4=1 data-file-group-hidden-4=',
      'block-13 data-file-group=block-5 data-span-2=1 data-file-group-hidden-2= data-span-3=1 data-file-group-hidden-3= data-span-4=1 data-file-group-hidden-4=',
      'block-14 data-file-group=block-5 data-span-2=1 data-row-end-2= data-file-group-hidden-2= data-span-3=1 data-file-group-hidden-3= data-span-4=1 data-file-group-hidden-4=',
      'footer:block-5',
      'block-15',
      'block-16 data-file-group=block-16 data-own-shape=',
      'footer:block-16',
      'block-17',
      'block-18 data-file-group=block-18 data-span-2=2 data-row-end-2= data-span-3=2 data-span-4=2',
      'footer:block-18',
      'lost',
      'end',
    ]);

    await act(async () => {
      editor.root.unmount();
      rendered.root.unmount();
    });
  });

  it('signs and loads nothing behind the "+N" tile of a read-only editor, and every tile once it is editable', async () => {
    signed.mockClear();
    const props = { id: 'read-only', defaultValue: document, updateData: () => {}, media: { tenantId, organizationId }, trailingBlock: false };
    const readOnly = await mount(<BlockNote {...props} editable={false} />);
    await vi.waitFor(() => expect(readOnly.container.querySelector('img[src^="https://signed.example.test/"]')).not.toBeNull());
    expect(signed).not.toHaveBeenCalledWith(hiddenImageId);
    expect(readOnly.container.querySelectorAll('[data-file-group-hidden-4] img[src], [data-file-group-hidden-4] video[src]')).toHaveLength(0);

    await act(async () => readOnly.root.render(<BlockNote {...props} editable />));
    await vi.waitFor(() => expect(signed).toHaveBeenCalledWith(hiddenImageId));
    await act(async () => readOnly.root.unmount());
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
