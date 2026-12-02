// @vitest-environment jsdom
import i18n from 'i18next';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { appConfig } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Presigning waits for the test, so the first pass (unresolved refs) is committed and observed on its own.
let releasePresign = () => {};
const presignGate = new Promise<void>((resolve) => {
  releasePresign = resolve;
});
const getPresignedUrlBatched = vi.fn(async (attachmentId: string) => {
  await presignGate;
  return `https://signed.example.test/${attachmentId}`;
});
class PresignRejectedError extends Error {}
vi.mock('~/modules/attachment/presign-batch', () => ({
  getPresignedUrlBatched: (attachmentId: string) => getPresignedUrlBatched(attachmentId),
  PresignRejectedError,
}));
vi.mock('~/modules/attachment/offline/storage-service', () => ({
  attachmentStorage: { getSharedBlobUrl: async () => null, createBlobUrlWithVariant: async () => null },
}));
vi.mock('~/modules/attachment/offline/download-service', () => ({ downloadService: { queueForDownload: vi.fn() } }));
const cachedRows = new Map<string, { id: string; keys: { original: string }; createdBy: { id: string; name: string } | null }>();
vi.mock('~/modules/attachment/query', () => ({
  findAttachmentInCache: (id: string) => cachedRows.get(id),
  fetchAttachment: async () => null,
}));
vi.mock('~/modules/attachment/dialog/open-attachment-dialog', () => ({ openAttachmentDialog: vi.fn() }));

const { BlockNoteFullHtml, precomputeDocumentHtml } = await import('~/modules/common/blocknote/full-html');
const { useStaticDocumentsReady } = await import('~/modules/common/blocknote/lazy-full-html');
const { clearStoredUploads } = await import('~/modules/attachment/helpers/pending-uploads');
const { pastedFile } = await import('~/modules/common/blocknote/helpers/text-file');
const { locales } = await import('~/lib/i18n-locales');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const organizationId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const otherOrganizationId = '0199a1b2-c3d4-7e5f-8a6b-000000000000';
const attachmentId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';
const cdn = appConfig.s3.publicCDNUrl;
const ownKey = `${organizationId}/user-1/photo.webp`;

// With the file's own type and size, as an upload writes them: the block's element still names the block type.
const image = (url: string, id: string) => ({
  id,
  type: 'image',
  props: { url, name: 'image.png', mimeType: 'image/png', size: 2048 },
  children: [],
});
const paragraph = (text: string) => ({
  id: 'text',
  type: 'paragraph',
  props: {},
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});

/** Every `<img>` src the render ever placed in the DOM, first pass included. */
const watchImageSources = (root: HTMLElement) => {
  const sources: (string | null)[] = [];
  const collect = (node: Node) => {
    if (!(node instanceof Element)) return;
    const images = node.matches('img') ? [node] : [...node.querySelectorAll('img')];
    for (const img of images) sources.push(img.getAttribute('src'));
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(collect);
  });
  observer.observe(root, { childList: true, subtree: true });
  return { sources, stop: () => observer.disconnect() };
};

describe('BlockNoteFullHtml media', () => {
  const container = document.createElement('div');
  const root = createRoot(container);

  afterEach(() => act(() => root.render(null)));

  it('must not load media from outside the organization via a static document', async () => {
    const bypasses = [
      '//evil.example/pixel.png',
      'https://i.imgur.com/abc123.png',
      `${otherOrganizationId}/user-2/contract.png`,
      `${organizationId}/../${otherOrganizationId}/user-2/contract.png`,
    ];
    const document = JSON.stringify([
      ...bypasses.map((url, i) => image(url, `bypass-${i}`)),
      image(ownKey, 'own-key'),
      image(attachmentId, 'attachment'),
      paragraph('text survives'),
    ]);
    const watcher = watchImageSources(container);

    const sourcesNow = () => [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
    // A refused reference renders nothing at all: no image, no empty file placeholder.
    const imageBlockCount = () => container.querySelectorAll('[data-content-type="image"]').length;

    await act(async () => root.render(<BlockNoteFullHtml id="doc" defaultValue={document} tenantId="tenant-1" organizationId={organizationId} />));
    // First pass: the unresolved blocks, painted while the presign is pending. Their boxes hold no source: an id or a key is no URL.
    await vi.waitFor(() => expect(container.textContent).toContain('text survives'));
    expect(sourcesNow()).toEqual([null, null]);
    expect(imageBlockCount()).toBe(2);

    // The resolved pass swaps in the presigned URL, the last source to arrive.
    await act(async () => releasePresign());
    await vi.waitFor(() => expect(sourcesNow()).toContain(`https://signed.example.test/${attachmentId}`));
    watcher.stop();

    expect(sourcesNow()).toEqual([`${cdn}/${ownKey}`, `https://signed.example.test/${attachmentId}`]);
    expect(imageBlockCount()).toBe(2);
    // No render pass, first or resolved, ever held an <img> for a refused reference.
    expect(watcher.sources.filter((src) => bypasses.some((ref) => src?.includes(ref)))).toEqual([]);
  });

  // What a client writes through Yjs reaches every open editor before the relay blanks it; each render reads the card through the same check.
  it('must not load an image from another site, or link to a script, via a link card', async () => {
    const asset = `${appConfig.mediaAssetOrigin}/${'b'.repeat(64)}.png`;
    const card = (id: string, props: Record<string, unknown>) => ({
      id,
      type: 'linkCard',
      props: { url: 'https://www.example.com/post', title: 'A post', fetchStatus: 'ok', ...props },
      children: [],
    });
    const document = JSON.stringify([
      card('external', { image: 'https://evil.example/pixel.png', icon: asset, publisher: 'Bank' }),
      card('script', { url: 'javascript:alert(1)', image: asset }),
      paragraph('text survives'),
    ]);
    const watcher = watchImageSources(container);

    await act(async () => root.render(<BlockNoteFullHtml id="doc" defaultValue={document} organizationId={organizationId} />));
    await vi.waitFor(() => expect(container.textContent).toContain('text survives'));
    watcher.stop();

    expect(watcher.sources.filter((src) => src?.includes('evil.example'))).toEqual([]);
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([asset]);
    const links = [...container.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]);
    expect(links).toEqual([['https://www.example.com/post', '_blank', 'noopener noreferrer']]);
    // The card names the host it links to, never the page's own claim.
    expect(container.textContent).toContain('example.com');
    expect(container.textContent).not.toContain('Bank');
    expect(container.textContent).toContain('javascript:alert(1)');
  });

  it('shows whose device holds a file not uploaded yet, renders nothing for a gone one, and shows the file once it arrives', async () => {
    releasePresign();
    const pendingId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1b01';
    const goneId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1b02';
    const localKey = 'blob:http://localhost:3000/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2f';
    cachedRows.set(pendingId, { id: pendingId, keys: { original: localKey }, createdBy: { id: 'user-2', name: 'Ada Lovelace' } });
    getPresignedUrlBatched.mockImplementation(async (id) => {
      if (id === goneId) throw new PresignRejectedError();
      return `https://signed.example.test/${id}`;
    });

    const document = JSON.stringify([image(goneId, 'gone'), image(pendingId, 'pending'), paragraph('text survives')]);
    await act(async () => root.render(<BlockNoteFullHtml id="doc" defaultValue={document} tenantId="tenant-1" organizationId={organizationId} />));

    const placeholder = () => container.querySelector('.bn-file-tile[data-view="icon"] .bn-file-tile-note');
    await vi.waitFor(() => expect(placeholder()).not.toBeNull());
    expect(container.querySelectorAll('[data-content-type="image"]')).toHaveLength(1);
    expect(container.querySelector('.bn-add-file-button')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(getPresignedUrlBatched).not.toHaveBeenCalledWith(pendingId);

    cachedRows.set(pendingId, { id: pendingId, keys: { original: `${organizationId}/user-2/arrived.png` }, createdBy: null });
    await act(async () => clearStoredUploads((id) => id === pendingId));
    await vi.waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe(`https://signed.example.test/${pendingId}`));
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(placeholder()).toBeNull();
    cachedRows.clear();
    getPresignedUrlBatched.mockReset();
  });

  it('must not crash on, or load media from, a malformed stored document', async () => {
    const hidden = '//evil.example/hidden.png';
    const document = JSON.stringify([
      { id: 'string-props', type: 'image', props: 'https://evil.example/pixel.png', children: [] },
      { id: 'null-props', type: 'image', props: null, children: [] },
      { id: 'untyped', type: 123, props: {}, children: [image(hidden, 'hidden')] },
      null,
      { ...paragraph('children not a list'), id: 'odd-children', children: 'not a list' },
      paragraph('text survives'),
    ]);
    const watcher = watchImageSources(container);

    await act(async () => root.render(<BlockNoteFullHtml id="doc" defaultValue={document} tenantId="tenant-1" organizationId={organizationId} />));
    await vi.waitFor(() => expect(container.textContent).toContain('text survives'));
    watcher.stop();

    expect(container.textContent).toContain('children not a list');
    expect(watcher.sources.filter((src) => src?.includes('evil.example'))).toEqual([]);
  });
});

// A text file as an upload writes it: the block keeps the file's first lines as its excerpt.
const textFile = (id: string, name: string, excerpt: string, size: number) => ({
  id,
  type: 'file',
  props: { url: attachmentId, name, mimeType: 'text/plain', size, excerpt },
  children: [],
});

describe('BlockNoteFullHtml: text file previews', () => {
  const container = document.createElement('div');
  const root = createRoot(container);

  beforeAll(() => i18n.init({ lng: 'en', resources: locales, ns: ['c'], defaultNS: 'c' }));
  afterEach(() => act(() => root.render(null)));

  /** Commits a document whose first pass is computed ahead, as a list warms its rows: the first commit is the first pass. */
  const renderFirstPass = (document: string) => {
    precomputeDocumentHtml(document, organizationId);
    act(() => root.render(<BlockNoteFullHtml id="doc" defaultValue={document} tenantId="tenant-1" organizationId={organizationId} />));
  };

  it('shows a table file as a table and Markdown formatted in its first pass, without a row the excerpt cut', () => {
    renderFirstPass(
      JSON.stringify([
        // Older excerpts are a fixed number of characters: this one ends inside its third row.
        textFile('csv', 'Pasted table.csv', 'Name,Owner\nWeb,Ana\nPhone,Me', 4096),
        textFile('md', 'Release notes.md', '## Release notes\n\n- Faster load\n', 33),
      ]),
    );

    const table = container.querySelector('[data-id="csv"] table');
    expect([...(table?.querySelectorAll('th') ?? [])].map((cell) => cell.textContent)).toEqual(['Name', 'Owner']);
    expect([...(table?.querySelectorAll('tbody tr') ?? [])].map((row) => row.textContent)).toEqual(['WebAna']);
    expect(container.querySelector('[data-id="md"] h2')?.textContent).toBe('Release notes');
    expect(container.querySelector('[data-id="md"] li')?.textContent).toBe('Faster load');
  });

  it('must name the format of each text file a paste makes on its size line: a Markdown file says "Markdown", not "Text"', () => {
    const made = {
      markdown: pastedFile({ type: 'markdown', text: '# Release notes\n\n- Faster load\n' }),
      table: pastedFile({ type: 'table', html: '', rows: [['Name', 'Owner']], listedRows: 1 }),
      typescript: pastedFile({ type: 'code', text: 'export const parse = () => 1;\n', language: 'typescript' }),
      python: pastedFile({ type: 'code', text: 'def parse():\n    return 1\n', language: 'python' }),
      json: pastedFile({ type: 'code', text: '{ "a": 1 }', language: 'json' }),
      text: pastedFile({ type: 'text', text: 'first\nsecond\n' }),
    };
    renderFirstPass(
      JSON.stringify(
        Object.entries(made).map(([id, file]) => ({
          id,
          type: 'file',
          props: { url: attachmentId, name: file.name, mimeType: file.type, size: 2048, excerpt: 'first line\n' },
          children: [],
        })),
      ),
    );

    const sizeLine = (id: string) => container.querySelector(`[data-id="${id}"] .bn-file-row-meta`)?.textContent;
    expect(Object.fromEntries(Object.keys(made).map((id) => [id, sizeLine(id)]))).toEqual({
      markdown: 'Markdown · 2 KB',
      table: 'CSV · 2 KB',
      typescript: 'TypeScript · 2 KB',
      python: 'Python · 2 KB',
      json: 'JSON · 2 KB',
      text: 'Text · 2 KB',
    });
  });

  it('must name a language by any of its extensions on the size line: a .yml file says "YAML", as a .yaml one does', () => {
    renderFirstPass(JSON.stringify([textFile('yml', 'compose.yml', 'services:\n', 2048), textFile('yaml', 'compose.yaml', 'services:\n', 2048)]));
    const sizeLine = (id: string) => container.querySelector(`[data-id="${id}"] .bn-file-row-meta`)?.textContent;
    expect([sizeLine('yml'), sizeLine('yaml')]).toEqual(['YAML · 2 KB', 'YAML · 2 KB']);
  });

  // The header a paste writes on a file of formatted text: files stored with it read as such for as long as they exist
  const formattedHeader = '<!doctype html><meta charset="utf-8"><meta name="generator" content="BlockNote">';

  it('must not show a file of formatted text a paste made as HTML code: it says "Formatted text" and shows its lines formatted', () => {
    renderFirstPass(
      JSON.stringify([
        textFile(
          'formatted',
          'Freeze plan.html',
          `${formattedHeader}\n<h2>Freeze plan</h2>\n<p>\uFFFC</p>\n<p>The freeze starts on <strong>Monday</strong>.</p>\n`,
          2048,
        ),
        textFile('code', 'index.html', '<!doctype html>\n<html>\n<body></body>\n</html>\n', 2048),
      ]),
    );

    const sizeLine = (id: string) => container.querySelector(`[data-id="${id}"] .bn-file-row-meta`)?.textContent;
    expect([
      sizeLine('formatted'),
      container.querySelector('[data-id="formatted"] .bn-file-preview h2')?.textContent,
      container.querySelector('[data-id="formatted"] .bn-file-preview strong')?.textContent,
      // A blank line Google Docs pastes holds the object replacement character, a box where it shows
      container.querySelector('[data-id="formatted"] .bn-file-preview')?.textContent?.includes('\uFFFC'),
      sizeLine('code'),
      !!container.querySelector('[data-id="code"] pre.bn-file-preview-code'),
    ]).toEqual(['Formatted text · 2 KB', 'Freeze plan', 'Monday', false, 'HTML · 2 KB', true]);
  });

  it('must not run, load, link or style anything a hostile excerpt of formatted text holds', async () => {
    const hostile = [
      formattedHeader,
      '<h2 onclick="window.pwned=1" style="position:fixed">Title</h2>',
      '<script>window.pwned = 2</script><img src="https://evil.example/pixel.png" onerror="window.pwned=3">',
      '<p><a href="javascript:window.pwned=4">link</a> <iframe src="https://evil.example/frame"></iframe></p>',
      '',
    ].join('\n');
    const watcher = watchImageSources(container);
    renderFirstPass(JSON.stringify([textFile('hostile', 'Notes.html', hostile, new TextEncoder().encode(hostile).length)]));
    await act(async () => releasePresign());
    watcher.stop();

    const preview = container.querySelector('[data-id="hostile"] .bn-file-preview');
    expect([
      preview?.querySelector('h2')?.textContent,
      preview?.querySelectorAll('img, script, style, iframe, a, link, meta').length,
      [...(preview?.querySelectorAll('*') ?? [])].filter((element) => element.attributes.length > 0),
      watcher.sources,
      (window as { pwned?: number }).pwned,
    ]).toEqual(['Title', 0, [], [], undefined]);
  });

  it('must not run, load, link or style anything a hostile Markdown excerpt holds', async () => {
    const hostile = [
      '# Title<img src=x onerror="window.pwned=1">',
      '<script>window.pwned = 2</script>',
      '<style>body { display: none }</style>',
      '[link](javascript:window.pwned=3) ![pixel](https://evil.example/pixel.png)',
      '<iframe src="https://evil.example/frame"></iframe>',
      '<a href="https://evil.example" style="position: fixed; inset: 0">overlay</a>',
      '<svg><image href="https://evil.example/svg.png" /></svg>',
      '<p class="bn-file-actions" data-pinned id="x" onclick="window.pwned=4">plain</p>',
      '',
      '| a | b |',
      '| - | - |',
      '| <img src=//evil.example/cell.png> | `code` |',
      '',
    ].join('\n');
    const watcher = watchImageSources(container);
    renderFirstPass(JSON.stringify([textFile('hostile', 'notes.md', hostile, new TextEncoder().encode(hostile).length)]));
    await act(async () => releasePresign());
    watcher.stop();

    const preview = container.querySelector('[data-id="hostile"] .bn-file-preview');
    expect(preview?.querySelector('h1')?.textContent).toBe('Title');
    expect(preview?.querySelectorAll('img, script, style, iframe, svg, image, a, link')).toHaveLength(0);
    expect([...(preview?.querySelectorAll('*') ?? [])].filter((element) => element.attributes.length > 0)).toEqual([]);
    expect(watcher.sources).toEqual([]);
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it('must not crash on a file name or a code language that names a member of Object.prototype', async () => {
    const ids = Object.getOwnPropertyNames(Object.prototype);
    const document = JSON.stringify([
      ...ids.map((id, index) => textFile(`file-${index}`, `notes.${id}`, 'first line\nsecond line\n', 4096)),
      ...ids.map((id, index) => ({
        id: `code-${index}`,
        type: 'codeBlock',
        props: { language: id },
        content: [{ type: 'text', text: 'x', styles: {} }],
        children: [],
      })),
      paragraph('text survives'),
    ]);
    renderFirstPass(document);
    await act(async () => releasePresign());

    await vi.waitFor(() => expect(container.textContent).toContain('text survives'));
    for (const [index, id] of ids.entries()) {
      expect(container.querySelector(`[data-id="file-${index}"] .bn-file-row-name`)?.textContent).toBe(`notes.${id}`);
      expect(container.querySelector(`[data-id="file-${index}"] .bn-file-preview`)?.textContent).toContain('second line');
    }
  });
});

describe('BlockNoteFullHtml: documents BlockNote cannot render', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  // A render error thrown outside React (a microtask, a promise) is uncaught: no boundary sees it.
  const crashes: unknown[] = [];
  const record = (err: unknown) => void crashes.push(err);

  beforeAll(() => {
    process.on('uncaughtException', record);
    process.on('unhandledRejection', record);
  });

  afterAll(() => {
    process.off('uncaughtException', record);
    process.off('unhandledRejection', record);
  });

  afterEach(() => act(() => root.render(null)));

  const unknownType = JSON.stringify([
    { id: 'unknown', type: 'x', props: {}, content: [], children: [{ ...paragraph('nested survives'), id: 'nested' }] },
    { id: 'inherited', type: 'toString', props: {}, content: [], children: [] },
    paragraph('text survives'),
  ]);
  // Passes the block schema check: a paragraph whose inline node BlockNote does not know.
  const unknownInline = JSON.stringify([{ id: 'inline', type: 'paragraph', props: {}, content: [{ type: 'x' }], children: [] }]);

  it('must not blank a document via a block type outside the schema: its nested blocks and the rest render', async () => {
    await act(async () => root.render(<BlockNoteFullHtml id="doc" defaultValue={unknownType} organizationId={organizationId} />));

    await vi.waitFor(() => expect(container.textContent).toContain('text survives'));
    expect(container.textContent).toContain('nested survives');
    expect(crashes).toEqual([]);
  });

  it('must not fail other documents via one BlockNote cannot render', async () => {
    let ready = false;
    const documents = [unknownInline, '{"type":"x"}', unknownType, JSON.stringify([paragraph('warm document')])];
    const Harness = () => {
      ready = useStaticDocumentsReady(documents, organizationId);
      return null;
    };

    await act(async () => root.render(<Harness />));
    await vi.waitFor(() => expect(ready).toBe(true));

    // The broken document renders nothing, and a warmed one paints from the first pass.
    await act(async () =>
      root.render(
        <>
          <BlockNoteFullHtml id="broken" defaultValue={unknownInline} organizationId={organizationId} />
          <BlockNoteFullHtml id="warm" defaultValue={documents[3]} organizationId={organizationId} />
        </>,
      ),
    );
    expect(container.textContent).toContain('warm document');
    await vi.waitFor(() => expect(container.querySelector('#broken')?.textContent).toBe(''));
    expect(crashes).toEqual([]);
  });
});
