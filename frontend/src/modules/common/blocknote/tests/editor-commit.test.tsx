// review:unreviewed

// @vitest-environment jsdom
import { BlockNoteEditor, type PartialBlock } from '@blocknote/core';
import { blocksToYXmlFragment } from '@blocknote/core/yjs';
import { act, type ComponentProps, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { BlockNoteContentApi, CollaborationBundle } from '~/modules/common/blocknote/blocknote-editor';

// The editor and its commit paths are real; only the host's outward boundaries are inert.
vi.mock('~/query/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});
vi.mock('~/hooks/use-online-manager', () => ({ useOnlineManager: () => true }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: 'token', error: null }),
}));
let liveConnection: unknown = null;
vi.mock('~/modules/common/yjs/use-yjs-connection', () => ({
  useYjsConnection: ({ enabled }: { enabled: boolean }) => (enabled ? liveConnection : null),
  useCreatePending: () => false,
  useIsStoredYDoc: () => false,
}));
vi.mock('~/modules/user/user-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/user/user-store')>()),
  useCurrentUser: () => ({ name: 'Editor' }),
}));

const { editorBlockNoteSchema } = await import('~/modules/common/blocknote/blocknote-schema');
const { checklistExtension } = await import('~/modules/common/blocknote/custom-elements/checklist/checklist-extension');
const { BlockNote } = await import('~/modules/common/blocknote/blocknote-editor');
const { CollaborativeBlockNote } = await import('~/modules/common/description/collaborative-blocknote');
const { setRouter } = await import('~/routes/-router-instance');
const { appConfig } = await import('shared');

type CustomPartialBlock = PartialBlock<
  typeof editorBlockNoteSchema.blockSchema,
  typeof editorBlockNoteSchema.inlineContentSchema,
  typeof editorBlockNoteSchema.styleSchema
>;

const headless = BlockNoteEditor.create({ schema: editorBlockNoteSchema, _headless: true, extensions: [checklistExtension()] });

/** The editor's serialization of `blocks`: an untouched editor holds exactly this string. */
const serialize = (blocks: CustomPartialBlock[]) => {
  headless.replaceBlocks(headless.document, blocks);
  return JSON.stringify(headless.document);
};

const checklist = (text: string): CustomPartialBlock[] => [{ id: 'item', type: 'checklistItem', content: text }];
const stored = serialize(checklist('todo'));
const otherStored = serialize(checklist('changed elsewhere'));

const beforeLoadListeners = new Set<() => void>();
setRouter({
  subscribe: (_event: string, listener: () => void) => {
    beforeLoadListeners.add(listener);
    return () => beforeLoadListeners.delete(listener);
  },
} as never);
const navigate = () =>
  act(() => {
    for (const listener of beforeLoadListeners) listener();
  });

let root: Root;
let container: HTMLDivElement;
const contentApi = createRef<BlockNoteContentApi>();

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const editorElement = () => container.querySelector<HTMLElement>('.bn-editor') as HTMLElement;
const blur = () => act(() => editorElement().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
const pressEscape = () => act(() => editorElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const unmount = () => act(async () => root.unmount());
const edit = () => act(() => expect(contentApi.current?.toggleChecklist('item')).toBe(true));

// No Awareness: the editor runs without cursors.
const bundle = (fragment: Y.XmlFragment) => ({
  provider: {} as CollaborationBundle['provider'],
  fragment,
  user: { name: 'Editor', color: '#000000' },
});
const emptyFragment = () => new Y.Doc().getXmlFragment('document-store');
const seededFragment = () => blocksToYXmlFragment(headless, checklist('todo') as never, emptyFragment());

type BlockNoteProps = Partial<ComponentProps<typeof BlockNote>>;
type HostProps = Partial<ComponentProps<typeof CollaborativeBlockNote>>;

/** With Yjs off, `CollaborativeBlockNote` hosts the standalone editor on the stored description. */
const withYjsOff = () => {
  const enabled = appConfig.services.yjs.enabled;
  beforeEach(() => {
    appConfig.services.yjs.enabled = false;
  });
  afterEach(() => {
    appConfig.services.yjs.enabled = enabled;
  });
};

const renderHost = (props: HostProps) =>
  act(async () =>
    root.render(
      <CollaborativeBlockNote
        entityType="attachment"
        entityId="attachment-1"
        organizationId="org-1"
        canEdit
        description={stored}
        onCommit={() => {}}
        contentApiRef={contentApi}
        {...props}
      />,
    ),
  );

describe('standalone BlockNote commits', () => {
  const renderEditor = (props: BlockNoteProps) =>
    act(async () => root.render(<BlockNote id="doc" onCommit={() => {}} contentApiRef={contentApi} {...props} />));

  it('commits once for Escape followed by blur and unmount', async () => {
    const onCommit = vi.fn();
    const onEscape = vi.fn();
    await renderEditor({ defaultValue: stored, onCommit, onEscape });

    await edit();
    const edited = contentApi.current?.getContent();
    await pressEscape();
    await blur();
    await unmount();

    expect(onEscape).toHaveBeenCalledOnce();
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(edited);
  });

  it('commits a changed document on unmount when no blur fired', async () => {
    const onCommit = vi.fn();
    await renderEditor({ defaultValue: stored, onCommit });

    await edit();
    const edited = contentApi.current?.getContent();
    await unmount();

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(edited);
  });

  it('never commits an untouched document, on blur, Escape or unmount, though it serializes differently or defaultValue moved', async () => {
    const onCommit = vi.fn();
    const unnormalized = JSON.stringify([
      { id: 'p', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'hello', styles: {} }], children: [] },
    ]);
    await renderEditor({ defaultValue: unnormalized, onCommit });
    expect(contentApi.current?.getContent()).not.toBe(unnormalized);

    await renderEditor({ defaultValue: otherStored, onCommit });
    await blur();
    await pressEscape();
    await unmount();

    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('collaborative BlockNote commits', () => {
  const renderEditor = (fragment: Y.XmlFragment, props: BlockNoteProps = {}) =>
    act(async () =>
      root.render(<BlockNote id="doc" defaultValue="" onCommit={() => {}} contentApiRef={contentApi} collaboration={bundle(fragment)} {...props} />),
    );

  it('never commits an empty document, on blur, Escape or unmount', async () => {
    const onCommit = vi.fn();
    await renderEditor(emptyFragment(), { onCommit });

    await blur();
    await pressEscape();
    await unmount();

    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('CollaborativeBlockNote with Yjs off', () => {
  withYjsOff();

  it('writes on navigation only a user change, compared with the description current then', async () => {
    const onCommit = vi.fn();
    await renderHost({ onCommit });

    // Untouched: a description that moved after mount is no reason to write.
    await renderHost({ description: otherStored, onCommit });
    await navigate();
    expect(onCommit).not.toHaveBeenCalled();

    await edit();
    const edited = contentApi.current?.getContent();
    await navigate();
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(edited, false);

    // The description now holds the edit's own write: nothing is left to write.
    await renderHost({ description: edited, onCommit });
    await navigate();
    expect(onCommit).toHaveBeenCalledOnce();
  });
});

describe('CollaborativeBlockNote with Yjs on', () => {
  afterEach(() => {
    liveConnection = null;
  });

  it('makes no REST write on navigation or unmount, however the document changed: unmount patches the cache', async () => {
    liveConnection = {
      awareness: undefined,
      fragment: seededFragment(),
      phase: 'ready',
      transport: 'ws',
      rebuilds: 0,
      unsaved: false,
      storageFailed: false,
      rejection: null,
    };
    const onCommit = vi.fn();
    await renderHost({ onCommit });
    expect(contentApi.current?.getContent()).toBe(stored);

    await edit();
    await navigate();
    expect(onCommit).not.toHaveBeenCalled();
    const edited = contentApi.current?.getContent();
    await unmount();

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(edited, true);
  });
});

describe('BlockNote onEditorReady', () => {
  const renderEditor = (props: BlockNoteProps) =>
    act(async () => root.render(<BlockNote id="doc" defaultValue={stored} onCommit={() => {}} {...props} />));

  it('fires once per editor instance, whatever callback a re-render passes', async () => {
    const first = vi.fn();
    const second = vi.fn();
    await renderEditor({ onEditorReady: first });
    await renderEditor({ onEditorReady: second });

    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();

    await act(async () => root.render(<BlockNote key="rebuilt" id="doc" defaultValue={stored} onCommit={() => {}} onEditorReady={second} />));
    expect(second).toHaveBeenCalledOnce();
  });
});

describe('BlockNote commit through the content api', () => {
  it('commits a checklist toggle made on ready as a user change of a standalone editor', async () => {
    const onCommit = vi.fn();
    const toggleOnReady = () => {
      contentApi.current?.toggleChecklist('item');
      contentApi.current?.commit();
    };
    await act(async () =>
      root.render(<BlockNote id="doc" defaultValue={stored} onCommit={onCommit} contentApiRef={contentApi} onEditorReady={toggleOnReady} />),
    );

    expect(onCommit).toHaveBeenCalledExactlyOnceWith(contentApi.current?.getContent());
    expect(onCommit.mock.calls[0][0]).not.toBe(stored);
  });
});
