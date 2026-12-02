import { describe, expect, it } from 'vitest';
import { jsonLines } from './csv.ts';
import { type BundleEntry, utf8Length } from './entries.ts';
import { finishBundle } from './finish-bundle.ts';
import type { BundleLimits } from './limits.ts';
import { type BundleManifestContent, bundleFileListPath, bundleManifestPath, readManifest } from './manifest.ts';
import { bundleReadmePath } from './readme.ts';

const limits: BundleLimits = {
  filesPerVolume: 2,
  bytesPerVolume: 4000,
  volumesPerBundle: 5,
  textEntriesPerVolume: 10,
  textBytesPerVolume: 20_000,
  browserZipEntries: 65_534,
  browserMemoryBytes: 10_000,
};

const content: BundleManifestContent = {
  createdAt: '2026-11-30T10:00:00.000Z',
  scope: { entityType: 'organization', id: 'o1', name: 'Acme' },
  channels: [{ entityType: 'organization', id: 'o1', name: 'Acme', parentId: null }],
  people: [],
  sections: [{ entityType: 'attachment', version: 1, count: 3, data: ['data/attachment.jsonl'] }],
  skipped: [],
};

const entries: BundleEntry[] = [
  { path: 'data/attachment.jsonl', text: '{}\n' },
  { path: 'files/b.png', attachmentId: 'b', bytes: 3000 },
  { path: 'files/a.png', attachmentId: 'a', bytes: 500 },
  { path: 'files/c.png', attachmentId: 'c', variant: 'converted', bytes: 500 },
];

const textOf = (finished: ReturnType<typeof finishBundle>, path: string) =>
  'volumes' in finished ? finished.volumes[0].textEntries.find((entry) => entry.path === path)?.text : undefined;

// What an import reads to put each file back on its attachment, and what the packer writes into each volume.
describe('finishBundle', () => {
  it('adds to volume 1 a manifest of the true volume and file counts, and a file list naming the volume of each file', () => {
    const finished = finishBundle(entries, content, limits);
    if (!('volumes' in finished)) throw new Error(finished.refusal);

    expect(finished.volumes.map(({ fileEntries }) => fileEntries.map(({ path }) => path))).toEqual([['files/a.png', 'files/c.png'], ['files/b.png']]);
    expect(finished.volumes[0].textEntries.map(({ path }) => path)).toEqual([
      bundleReadmePath,
      'data/attachment.jsonl',
      bundleFileListPath,
      bundleManifestPath,
    ]);
    expect(textOf(finished, bundleReadmePath)).toContain('This export comes in 2 zips.');

    const manifest = readManifest(textOf(finished, bundleManifestPath));
    expect(manifest).toMatchObject({ manifest: { ...content, fileList: bundleFileListPath, fileCount: 3, volumeCount: 2 } });
    expect(textOf(finished, bundleFileListPath)).toBe(
      jsonLines([
        { path: 'files/a.png', attachmentId: 'a', variant: 'original', volume: 1 },
        { path: 'files/b.png', attachmentId: 'b', variant: 'original', volume: 2 },
        { path: 'files/c.png', attachmentId: 'c', variant: 'converted', volume: 1 },
      ]),
    );

    for (const volume of finished.volumes) {
      const bytes =
        volume.textEntries.reduce((sum, { text }) => sum + utf8Length(text), 0) +
        volume.fileEntries.reduce((sum, file) => sum + (file.bytes ?? 0), 0);
      expect(volume.bytes).toBe(bytes);
      expect(volume.bytes).toBeLessThanOrEqual(limits.bytesPerVolume);
    }
  });

  it('gives a bundle without files one volume', () => {
    const finished = finishBundle([{ path: 'data/attachment.jsonl', text: '' }], content, limits);
    expect('volumes' in finished && finished.volumes.length).toBe(1);
    expect(readManifest(textOf(finished, bundleManifestPath))).toMatchObject({ manifest: { fileCount: 0, volumeCount: 1 } });
    expect(textOf(finished, bundleFileListPath)).toBe('');
    expect(textOf(finished, bundleReadmePath)).not.toContain('## Volumes');
  });

  it('counts the three files it adds against the caps', () => {
    const full = [{ path: 'notes.md', text: 'x'.repeat(limits.bytesPerVolume - 100) }];
    expect(finishBundle(full, content, { ...limits, textBytesPerVolume: limits.bytesPerVolume - 50 })).toEqual({ refusal: 'text_too_large' });
    expect(finishBundle(full, content, { ...limits, textEntriesPerVolume: 3 })).toEqual({ refusal: 'too_many_text_entries' });
  });

  it.each([
    [bundleManifestPath, bundleManifestPath],
    ['readme.md', 'readme.md'],
  ])('refuses an entry at %s, the path of a file it adds in any letter case', (path, refused) => {
    expect(finishBundle([{ path, text: '{}' }], content, limits)).toEqual({ refusal: 'duplicate_path', path: refused });
  });
});
