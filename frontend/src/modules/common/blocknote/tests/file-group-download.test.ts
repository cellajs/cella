// review:unreviewed

import { strFromU8, strToU8, unzipSync } from 'fflate';
import i18n from 'i18next';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { locales } from '~/lib/i18n-locales';
import type { CustomBlock } from '~/modules/common/blocknote/types';

const events: string[] = [];
const saved: { name: string; blob: Blob }[] = [];
const toasts = { error: vi.fn(), warning: vi.fn() };

vi.mock('~/utils/download-file', () => ({ downloadFile: (name: string, blob: Blob) => void saved.push({ name, blob }) }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: toasts }));
vi.mock('~/modules/attachment/helpers/resolve-url', () => ({
  resolveOriginalFileUrl: async ({ url }: { url: string }) => {
    events.push(`resolve ${url}`);
    return url;
  },
}));

const { downloadGroupFiles } = await import('~/modules/common/blocknote/custom-elements/media/file-group-download');

// The text the stubbed fetch answers, by URL
const served = new Map<string, string>();
const fetchFile = async (url: string) => {
  events.push(`fetch ${url}`);
  if (url.startsWith('https://broken')) throw new TypeError('Failed to fetch');
  const text = served.get(url);
  return text === undefined ? new Response(null, { status: 404 }) : new Response(strToU8(text), { headers: { 'content-type': 'image/png' } });
};

interface FileSpec {
  name: string;
  url: string;
  type?: 'file' | 'image';
  mimeType?: string;
  size?: number | null;
}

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
  ) as CustomBlock[];

const serve = (name: string, text: string, spec: Partial<FileSpec> = {}): FileSpec => {
  const url = `https://cdn.test/${encodeURIComponent(name)}-${++counter}`;
  served.set(url, text);
  return { name, url, ...spec };
};

const unzipped = async (blob: Blob) =>
  Object.entries(unzipSync(new Uint8Array(await blob.arrayBuffer()))).map(([name, bytes]) => [name, strFromU8(bytes)]);

const media = { tenantId: 'tenant-1', organizationId: 'org-1' };
const options = { zipName: 'T1', signal: new AbortController().signal, onProgress: () => {} };

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: locales, ns: ['c', 'error'], defaultNS: 'c' });
});

beforeEach(() => {
  events.length = 0;
  saved.length = 0;
  served.clear();
  toasts.error.mockClear();
  toasts.warning.mockClear();
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', vi.fn(fetchFile));
});

describe('downloadGroupFiles', () => {
  it('zips the files it could fetch and names the ones it could not', async () => {
    const blocks = fileBlocks([
      { name: 'a.png', url: 'https://cdn.test/gone-first' },
      serve('a.png', 'a'),
      { name: 'gone.pdf', url: 'https://cdn.test/gone' },
      { name: 'offline.mov', url: 'https://broken.test/offline' },
      serve('b.png', 'b'),
      { name: 'uploading.png', url: '' },
    ]);
    await downloadGroupFiles(blocks, media, options);

    expect(await unzipped(saved[0].blob)).toEqual([
      ['a.png', 'a'],
      ['b.png', 'b'],
    ]);
    expect(toasts.warning).toHaveBeenCalledWith('4 files could not be downloaded', {
      description: 'a.png, gone.pdf, offline.mov, and uploading.png',
    });
    expect(events).not.toContain('fetch ');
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
      await downloadGroupFiles(largeGroup(), media, options);

      expect(showSaveFilePicker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'T1.zip' }));
      expect(events[0]).toBe('picker');
      expect(saved).toEqual([]);
      expect(disk.closed).toBe(true);
      expect(await unzipped(new Blob(disk.chunks.map((chunk) => new Uint8Array(chunk))))).toEqual([
        ['a.mov', 'a'],
        ['b.mov', 'b'],
      ]);
    });
  });
});
