// review:unreviewed

// @vitest-environment jsdom
import { act, type ComponentProps, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface EditorProps {
  editable?: boolean;
  collaboration?: { fragment: unknown; provider: { awareness: unknown } };
  onCommit: (blocks: string) => void;
  showFillStatus?: boolean;
}

const editors: EditorProps[] = [];
let editorMounts = 0;
vi.mock('~/modules/common/blocknote/blocknote-editor', () => ({
  BlockNote: (props: EditorProps) => {
    editors.push(props);
    useEffect(() => {
      editorMounts++;
    }, []);
    return null;
  },
}));
vi.mock('~/modules/common/blocknote/lazy-full-html', () => ({
  BlockNoteFullHtml: ({ defaultValue }: { defaultValue: string }) => <div data-static>{defaultValue}</div>,
}));
// One loose record for every phase: the component reads `transport` only when ready, `reason` and `wasReady` only when ended.
const connectionDefaults = {
  phase: 'ready' as 'syncing' | 'ready' | 'ended',
  transport: 'ws' as 'none' | 'ws' | 'http',
  reason: null as 'denied' | 'refused' | 'expired' | null,
  wasReady: true,
  rebuilds: 0,
  unsaved: false,
  storageFailed: false,
  presenceLive: true,
  refusal: null as 'too-large' | 'too-deep' | 'other' | null,
};
const connection = { awareness: {}, fragment: {}, ...connectionDefaults };
vi.mock('~/modules/common/yjs/use-yjs-connection', () => ({
  useYjsConnection: ({ enabled }: { enabled: boolean }) => (enabled ? { ...connection } : null),
  useCreatePending: () => false,
  useIsStoredYDoc: () => false,
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: 'token', error: null }),
}));
vi.mock('~/hooks/use-online-manager', () => ({ useOnlineManager: () => true }));
vi.mock('~/modules/common/yjs/boot', () => ({ isYjsEnabled: () => true }));
vi.mock('~/modules/user/user-store', () => ({ useCurrentUser: () => ({ name: 'Editor' }) }));
vi.mock('~/modules/common/blocknote/uploads/upload-host', () => ({
  UploadHostProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock('~/modules/common/description/random-color', () => ({ getRandomColor: () => '#000000' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const { CollaborativeBlockNote } = await import('~/modules/common/description/collaborative-blocknote');

let root: Root | undefined;
let container: HTMLDivElement;

async function render(props: Partial<ComponentProps<typeof CollaborativeBlockNote>> = {}) {
  if (!root) {
    container = document.createElement('div');
    root = createRoot(container);
  }
  await act(async () =>
    root?.render(
      <CollaborativeBlockNote
        entityType="attachment"
        entityId="attachment-1"
        tenantId="tenant-1"
        organizationId="org-1"
        canEdit
        description={null}
        onCommit={() => {}}
        waitingFallback={<p>waiting</p>}
        {...props}
      />,
    ),
  );
}

const status = () => container.querySelector('[role="status"]')?.textContent ?? null;
const showsStatic = () => container.textContent?.includes('waiting') ?? false;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  editors.length = 0;
  editorMounts = 0;
  Object.assign(connection, { fragment: {}, ...connectionDefaults });
});

describe('CollaborativeBlockNote after the relay reseeded the document', () => {
  it('must not keep an editor on a dropped document: it shows the static while the fresh one syncs, then mounts on the new fragment', async () => {
    await render();
    const dropped = editors.at(-1)?.collaboration?.fragment;
    expect(dropped).toBe(connection.fragment);

    // The connection replaced its document; the new one is not ready yet.
    Object.assign(connection, { fragment: {}, phase: 'syncing', rebuilds: 1 });
    const rendered = editors.length;
    await render();
    expect(editors).toHaveLength(rendered);
    expect(showsStatic()).toBe(true);

    Object.assign(connection, { phase: 'ready', transport: 'ws' });
    await render();
    expect(editorMounts).toBe(2);
    expect(showsStatic()).toBe(false);
    expect(editors.at(-1)?.collaboration?.fragment).toBe(connection.fragment);
    expect(editors.at(-1)?.collaboration?.fragment).not.toBe(dropped);
  });
});

describe('CollaborativeBlockNote after the session ends', () => {
  it('must not accept edits once the relay kept refusing tokens: the read-only editor keeps what it holds, which stays stored', async () => {
    await render();
    // Positive control: a live collaborative editor is editable.
    expect(editors.at(-1)?.collaboration).toBeDefined();
    expect(editors.at(-1)?.editable).toBe(true);
    expect(status()).toBeNull();

    Object.assign(connection, { phase: 'ended', reason: 'expired' });
    await render();

    const last = editors.at(-1);
    expect(last?.collaboration).toBeDefined();
    expect(last?.editable).toBe(false);
    expect(editorMounts).toBe(1);
    expect(status()).toBe('error:sync_token_expired.text');
  });
});

describe('CollaborativeBlockNote while the entity refuses the document', () => {
  it('must not let edits go unstored without a word: a line says why above the same editor, which stays editable so it can be shortened', async () => {
    await render();
    expect(status()).toBeNull();

    connection.refusal = 'too-large';
    await render();
    expect(status()).not.toBeNull();
    // Alone: the editor's own line that the description is full would ask for the same shortening
    expect(editors.at(-1)?.showFillStatus).toBe(false);

    connection.refusal = null;
    await render();
    expect(status()).toBeNull();
    expect(editors.at(-1)?.showFillStatus).toBe(true);
    expect(editorMounts).toBe(1);
    expect(editors.every((editor) => editor.editable)).toBe(true);
  });
});

describe('CollaborativeBlockNote off the relay', () => {
  it('must not remount the editor across a switch of transport: ws, then http, then ws again keep one instance', async () => {
    await render();
    const fragment = editors.at(-1)?.collaboration?.fragment;
    expect(status()).toBeNull();

    connection.transport = 'http';
    await render();
    expect(status()).toBe('c:sync_limited.text');

    connection.transport = 'ws';
    await render();
    expect(status()).toBeNull();

    expect(editorMounts).toBe(1);
    expect(editors.at(-1)?.collaboration?.fragment).toBe(fragment);
    expect(editors.every((editor) => editor.editable)).toBe(true);
  });
});
