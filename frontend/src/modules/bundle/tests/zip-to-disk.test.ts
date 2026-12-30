// review:unreviewed

import { unzipSync } from 'fflate';
import type { BundleTextEntry } from 'shared/bundle/entries';
import { afterEach, describe, expect, it } from 'vitest';
import type { ZipTarget } from '~/modules/bundle/helpers/zip-target';
import { type ZipRejection, zipToDisk } from '~/modules/bundle/helpers/zip-to-disk';

const disk = { chunks: [] as Uint8Array[], aborted: false };

const target: ZipTarget = {
  streamsToDisk: true,
  write: async (chunk) => void disk.chunks.push(chunk),
  close: async () => {},
  abort: async () => {
    disk.aborted = true;
  },
};

const write = (entries: BundleTextEntry[]) => zipToDisk(entries, target, { signal: new AbortController().signal, onProgress: () => {} });

afterEach(() => {
  disk.chunks = [];
  disk.aborted = false;
});

// An unpacker trusts the zip's paths: no entry may end up outside the folder or overwrite another entry.
describe('zipToDisk', () => {
  it.each<[string, ZipRejection]>([
    ['../../evil.sh', 'unsafe_path'],
    ['task/A.md', 'duplicate_path'],
  ])('rejects %j and drops the file', async (path, reason) => {
    const entries = [
      { path: 'task/a.md', text: 'first' },
      { path, text: 'second' },
    ];
    await expect(write(entries)).rejects.toMatchObject({ reason, path });
    expect(disk.aborted).toBe(true);
  });

  it('writes safe, distinct paths as they are', async () => {
    await write([
      { path: 'task/a.md', text: 'x' },
      { path: 'Café/é.md', text: 'y' },
    ]);
    const zip = new Uint8Array(disk.chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let at = 0;
    for (const chunk of disk.chunks) {
      zip.set(chunk, at);
      at += chunk.length;
    }
    expect(Object.keys(unzipSync(zip))).toEqual(['task/a.md', 'Café/é.md']);
  });
});
