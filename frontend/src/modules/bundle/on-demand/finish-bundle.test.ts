// review:unreviewed

import { type BundleEntry, utf8Length } from 'shared/bundle/entries';
import type { BundleLimits } from 'shared/bundle/limits';
import { type BundleManifestContent, bundleFileListPath, bundleManifestPath, bundleReadmePath } from 'shared/bundle/manifest';
import { describe, expect, it } from 'vitest';
import { finishBundle, jsonLines } from '~/modules/bundle/on-demand/finish-bundle';

const limits: BundleLimits = {
  filesPerVolume: 2,
  bytesPerVolume: 4000,
  volumesPerBundle: 5,
  textEntriesPerVolume: 10,
  textBytesPerVolume: 20_000,
};

const content: BundleManifestContent = {
  createdAt: '2026-11-30T10:00:00.000Z',
  scope: { entityType: 'organization', id: 'o1', name: 'Acme' },
  channels: [{ entityType: 'organization', id: 'o1', name: 'Acme', parentId: null }],
  people: [],
  sections: [{ entityType: 'attachment', version: 1, count: 3, data: ['data/attachment.jsonl'] }],
  typesLeftOut: [],
};

const entries: BundleEntry[] = [
  { path: 'data/attachment.jsonl', text: '{}\n' },
  { path: 'files/b.png', attachmentId: 'b', bytes: 3000 },
  { path: 'files/a.png', attachmentId: 'a', bytes: 500 },
  { path: 'files/c.png', attachmentId: 'c', bytes: 500 },
];

const textOf = (finished: ReturnType<typeof finishBundle>, path: string) =>
  'volumes' in finished ? finished.volumes[0].textEntries.find((entry) => entry.path === path)?.text : undefined;

const manifestOf = (finished: ReturnType<typeof finishBundle>): unknown => JSON.parse(textOf(finished, bundleManifestPath) ?? 'null');

// What an import reads to put each file back on its attachment, and what the packer writes into each volume.
describe('finishBundle', () => {
  it('adds to volume 1 a manifest of the true volume and file counts, and a file list holding the volume of each file', () => {
    const finished = finishBundle(entries, content, limits);
    if (!('volumes' in finished)) throw new Error(finished.rejection);

    expect(finished.volumes.map(({ fileEntries }) => fileEntries.map(({ path }) => path))).toEqual([['files/a.png', 'files/c.png'], ['files/b.png']]);
    expect(finished.volumes[0].textEntries.map(({ path }) => path)).toEqual([
      bundleReadmePath,
      'data/attachment.jsonl',
      bundleFileListPath,
      bundleManifestPath,
    ]);
    expect(manifestOf(finished)).toMatchObject({ ...content, fileList: bundleFileListPath, fileCount: 3, volumeCount: 2 });
    expect(textOf(finished, bundleFileListPath)).toBe(
      jsonLines([
        { path: 'files/a.png', attachmentId: 'a', volume: 1 },
        { path: 'files/b.png', attachmentId: 'b', volume: 2 },
        { path: 'files/c.png', attachmentId: 'c', volume: 1 },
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
    expect(manifestOf(finished)).toMatchObject({ fileCount: 0, volumeCount: 1 });
    expect(textOf(finished, bundleFileListPath)).toBe('');
  });

  it('counts the three files it adds against the caps', () => {
    const full = [{ path: 'notes.md', text: 'x'.repeat(limits.bytesPerVolume - 100) }];
    expect(finishBundle(full, content, { ...limits, textBytesPerVolume: limits.bytesPerVolume - 50 })).toEqual({ rejection: 'text_too_large' });
    expect(finishBundle(full, content, { ...limits, textEntriesPerVolume: 3 })).toEqual({ rejection: 'too_many_text_entries' });
  });

  it.each([
    [bundleManifestPath, bundleManifestPath],
    ['readme.md', 'readme.md'],
  ])('rejects an entry at %s, the path of a file it adds in any letter case', (path, rejected) => {
    expect(finishBundle([{ path, text: '{}' }], content, limits)).toEqual({ rejection: 'duplicate_path', path: rejected });
  });
});
