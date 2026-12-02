import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ZipRefusal } from '~/modules/bundle/on-demand/zip-to-disk';

const disk = { chunks: [] as Uint8Array[], aborted: false };

vi.stubGlobal('window', {
  showSaveFilePicker: async () => ({
    createWritable: async () => ({
      write: async (chunk: Uint8Array) => void disk.chunks.push(chunk),
      close: async () => {},
      abort: async () => {
        disk.aborted = true;
      },
    }),
  }),
});

const { zipToDisk } = await import('~/modules/bundle/on-demand/zip-to-disk');

afterEach(() => {
  disk.chunks = [];
  disk.aborted = false;
});

// Whoever unpacks the zip trusts its paths: an entry must never land outside the folder or over another one.
describe('zipToDisk', () => {
  it.each<[string, ZipRefusal]>([
    ['../../evil.sh', 'unsafe_path'],
    ['/etc/cron.d/x', 'unsafe_path'],
    ['a\\..\\b.md', 'unsafe_path'],
    ['C:/x.md', 'unsafe_path'],
    ['task/CON.md', 'unsafe_path'],
    ['task/a\u202egnp.md', 'unsafe_path'],
    ['task/A.md', 'duplicate_path'],
  ])('refuses %j and drops the file', async (path, reason) => {
    const entries = [
      { path: 'task/a.md', text: 'first' },
      { path, text: 'second' },
    ];
    await expect(zipToDisk(entries, 'x.zip')).rejects.toMatchObject({ reason, path });
    expect(disk.aborted).toBe(true);
  });

  it('writes safe, distinct paths as they are', async () => {
    await expect(
      zipToDisk(
        [
          { path: 'task/a.md', text: 'x' },
          { path: 'Café/é.md', text: 'y' },
        ],
        'x.zip',
      ),
    ).resolves.toEqual({ entries: 2, bytes: 2 });
    const zip = new Uint8Array(disk.chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let at = 0;
    for (const chunk of disk.chunks) {
      zip.set(chunk, at);
      at += chunk.length;
    }
    expect(Object.keys(unzipSync(zip))).toEqual(['task/a.md', 'Café/é.md']);
  });
});
