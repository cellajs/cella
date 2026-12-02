import { strFromU8, strToU8, unzipSync } from 'fflate';
import i18n from 'i18next';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { locales } from '~/lib/i18n-locales';
import type { CustomBlock } from '~/modules/common/blocknote/types';

const events: string[] = [];
const saved: { name: string; blob: Blob }[] = [];
const toasts = { error: vi.fn(), warning: vi.fn() };
const resolving: { held?: Promise<void> } = {};

vi.mock('~/lib/export', () => ({ downloadFile: (name: string, blob: Blob) => void saved.push({ name, blob }) }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: toasts }));
vi.mock('~/modules/attachment/helpers/resolve-url', () => ({
  resolveOriginalFileUrl: async ({ url }: { url: string }) => {
    events.push(`resolve ${url}`);
    await resolving.held;
    return url;
  },
}));

const { downloadGroupFiles } = await import('~/modules/common/blocknote/custom-elements/media/file-group-download');

// Each url the fetch serves, by what it answers
const served = new Map<string, string>();
const fetchFile = async (url: string, { signal }: { signal?: AbortSignal } = {}) => {
  events.push(`fetch ${url}`);
  if (url.startsWith('https://broken')) throw new TypeError('Failed to fetch');
  if (url.startsWith('https://slow'))
    return new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
  const text = served.get(url);
  return text === undefined ? new Response(null, { status: 404 }) : new Response(strToU8(text), { headers: { 'content-type': 'image/png' } });
};

type FileSpec = { name: string; url: string; type?: 'file' | 'image'; mimeType?: string; size?: number | null };

let counter = 0;
const fileBlocks = (files: FileSpec[]): CustomBlock[] =>
  JSON.parse(
    JSON.stringify(
      files.map(({ name, url, type = 'file', mimeType = 'application/octet-stream', size = 3 }) => ({
        id: `block-${++counter}`,
        type,
        props: { url, attachmentId: '', name, mimeType, size, caption: '' },
        children: [],
      })),
    ),
  );

const serve = (name: string, text: string, spec: Partial<FileSpec> = {}): FileSpec => {
  const url = `https://cdn.test/${encodeURIComponent(name)}-${++counter}`;
  served.set(url, text);
  return { name, url, ...spec };
};

const unzipped = async (blob: Blob) =>
  Object.entries(unzipSync(new Uint8Array(await blob.arrayBuffer()))).map(([name, bytes]) => [name, strFromU8(bytes)]);

const media = { tenantId: 'tenant-1', organizationId: 'org-1' };

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: locales, ns: ['c', 'error'], defaultNS: 'c' });
});

beforeEach(() => {
  events.length = 0;
  saved.length = 0;
  served.clear();
  resolving.held = undefined;
  toasts.error.mockClear();
  toasts.warning.mockClear();
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', vi.fn(fetchFile));
});

describe('downloadGroupFiles', () => {
  it('zips the files under their names, named as the host asks, after every URL is resolved', async () => {
    const blocks = fileBlocks([
      serve('photo.jpg', 'jpeg bytes', { type: 'image', mimeType: 'image/jpeg' }),
      serve('report.pdf', 'pdf bytes', { mimeType: 'application/pdf' }),
      serve('notes.txt', 'plain text, plain text, plain text', { mimeType: 'text/plain' }),
    ]);
    const progress: number[] = [];
    await downloadGroupFiles(blocks, media, { zipName: 'T2805 Fix: the build/deploy', onProgress: (bytes) => progress.push(bytes) });

    expect(saved.map(({ name }) => name)).toEqual(['T2805 Fix_ the build_deploy.zip']);
    expect(await unzipped(saved[0].blob)).toEqual([
      ['photo.jpg', 'jpeg bytes'],
      ['report.pdf', 'pdf bytes'],
      ['notes.txt', 'plain text, plain text, plain text'],
    ]);
    expect(events.findIndex((event) => event.startsWith('fetch'))).toBe(3);
    expect(progress.at(-1)).toBe(10 + 9 + 34);
    expect(toasts.warning).not.toHaveBeenCalled();
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it('names a zip without a host name by the date', async () => {
    await downloadGroupFiles(fileBlocks([serve('a.png', 'a'), serve('b.png', 'b')]), media);
    expect(saved[0].name).toMatch(/^Files \d{4}-\d{2}-\d{2}\.zip$/);
  });

  it('numbers names that repeat in any letter case and cleans unsafe ones', async () => {
    const blocks = fileBlocks([
      serve('Pasted image 1.png', 'first'),
      serve('Pasted image 1.png', 'second'),
      serve('pasted IMAGE 1.png', 'third'),
      serve('../../evil.png', 'fourth'),
      serve('', 'fifth'),
    ]);
    await downloadGroupFiles(blocks, media, { zipName: 'T1' });
    expect(await unzipped(saved[0].blob)).toEqual([
      ['Pasted image 1.png', 'first'],
      ['Pasted image 1 (2).png', 'second'],
      ['pasted IMAGE 1 (3).png', 'third'],
      ['_._evil.png', 'fourth'],
      ['file', 'fifth'],
    ]);
  });

  it('zips the files it could fetch and names the ones it could not', async () => {
    const blocks = fileBlocks([
      { name: 'a.png', url: 'https://cdn.test/gone-first' },
      serve('a.png', 'a'),
      { name: 'gone.pdf', url: 'https://cdn.test/gone' },
      { name: 'offline.mov', url: 'https://broken.test/offline' },
      serve('b.png', 'b'),
      { name: 'uploading.png', url: '' },
    ]);
    await downloadGroupFiles(blocks, media, { zipName: 'T1' });

    expect(await unzipped(saved[0].blob)).toEqual([
      ['a.png', 'a'],
      ['b.png', 'b'],
    ]);
    expect(toasts.warning).toHaveBeenCalledWith('4 files could not be downloaded', {
      description: 'a.png, gone.pdf, offline.mov, and uploading.png',
    });
    expect(events).not.toContain('fetch ');
  });

  it('saves the one file left as itself', async () => {
    await downloadGroupFiles(fileBlocks([{ name: 'gone.pdf', url: 'https://cdn.test/gone' }, serve('a.png', 'a')]), media, { zipName: 'T1' });
    expect(saved.map(({ name }) => name)).toEqual(['a.png']);
    expect(await saved[0].blob.text()).toBe('a');
    expect(toasts.warning).toHaveBeenCalledWith('1 file could not be downloaded', { description: 'gone.pdf' });
  });

  it('saves a group of one as that file, of the type the block names or else the one it was served with', async () => {
    await downloadGroupFiles(fileBlocks([serve('report.pdf', 'pdf bytes', { mimeType: 'application/pdf' })]), media, { zipName: 'T1' });
    await downloadGroupFiles(fileBlocks([serve('photo', 'png bytes', { mimeType: '' })]), media, { zipName: 'T1' });
    expect(saved.map(({ name, blob }) => [name, blob.type])).toEqual([
      ['report.pdf', 'application/pdf'],
      ['photo', 'image/png'],
    ]);
    expect(await saved[0].blob.text()).toBe('pdf bytes');
  });

  it('shows the error toast when no file could be fetched', async () => {
    await downloadGroupFiles(
      fileBlocks([
        { name: 'a.png', url: 'https://cdn.test/gone' },
        { name: 'b.png', url: '' },
      ]),
      media,
      { zipName: 'T1' },
    );
    expect(saved).toEqual([]);
    expect(toasts.error).toHaveBeenCalledWith('Download failed. Try again later.');
  });

  it('saves nothing and shows nothing once cancelled', async () => {
    const controller = new AbortController();
    const blocks = fileBlocks([serve('a.png', 'a'), { name: 'big.mov', url: 'https://slow.test/big' }, serve('b.png', 'b')]);
    const running = downloadGroupFiles(blocks, media, { zipName: 'T1', signal: controller.signal });
    await vi.waitFor(() => expect(events).toContain('fetch https://slow.test/big'));
    controller.abort();
    await running;

    expect(saved).toEqual([]);
    expect(events.filter((event) => event.startsWith('fetch'))).toHaveLength(2);
    expect(toasts.error).not.toHaveBeenCalled();
    expect(toasts.warning).not.toHaveBeenCalled();
  });

  it('ends at once when cancelled while the URLs resolve', async () => {
    resolving.held = new Promise<void>(() => {});
    const controller = new AbortController();
    const running = downloadGroupFiles(fileBlocks([serve('a.png', 'a'), serve('b.png', 'b')]), media, { signal: controller.signal });
    await vi.waitFor(() => expect(events.filter((event) => event.startsWith('resolve'))).toHaveLength(2));
    controller.abort();
    await running;
    expect(events.some((event) => event.startsWith('fetch'))).toBe(false);
    expect(saved).toEqual([]);
    expect(toasts.error).not.toHaveBeenCalled();
  });

  describe('above what memory holds', () => {
    const large = 200 * 1024 * 1024;
    const largeGroup = () => fileBlocks([serve('a.mov', 'a', { size: large }), serve('b.mov', 'b', { size: large })]);

    it('streams the zip to the file the save picker opens, before anything is resolved', async () => {
      const disk = { chunks: [] as Uint8Array[], closed: false };
      const showSaveFilePicker = vi.fn(async () => {
        events.push('picker');
        return {
          createWritable: async () => ({
            write: async (chunk: Uint8Array) => void disk.chunks.push(chunk),
            close: async () => {
              disk.closed = true;
            },
            abort: async () => {},
          }),
        };
      });
      vi.stubGlobal('window', { showSaveFilePicker });
      await downloadGroupFiles(largeGroup(), media, { zipName: 'T1' });

      expect(showSaveFilePicker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'T1.zip' }));
      expect(events[0]).toBe('picker');
      expect(saved).toEqual([]);
      expect(disk.closed).toBe(true);
      expect(await unzipped(new Blob(disk.chunks.map((chunk) => new Uint8Array(chunk))))).toEqual([
        ['a.mov', 'a'],
        ['b.mov', 'b'],
      ]);
    });

    it('saves nothing when the save picker is closed', async () => {
      vi.stubGlobal('window', {
        showSaveFilePicker: async () => {
          throw new DOMException('closed', 'AbortError');
        },
      });
      await downloadGroupFiles(largeGroup(), media, { zipName: 'T1' });
      expect(events).toEqual([]);
      expect(toasts.error).not.toHaveBeenCalled();
    });

    it('counts a file without a size as large as an upload may be', async () => {
      const showSaveFilePicker = vi.fn(async () => {
        throw new DOMException('closed', 'AbortError');
      });
      vi.stubGlobal('window', { showSaveFilePicker });
      const blocks = fileBlocks(Array.from({ length: 26 }, (_, index) => serve(`${index}.mov`, 'x', { size: null })));
      await downloadGroupFiles(blocks, media, { zipName: 'T1' });
      expect(showSaveFilePicker).toHaveBeenCalled();
    });

    it('saves each file as itself without a save picker', async () => {
      vi.stubGlobal('window', {});
      await downloadGroupFiles(largeGroup(), media, { zipName: 'T1' });
      expect(saved.map(({ name }) => name)).toEqual(['a.mov', 'b.mov']);
    });
  });
});
