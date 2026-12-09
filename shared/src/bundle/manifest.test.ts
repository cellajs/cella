import { describe, expect, it } from 'vitest';
import { type BundleManifest, bundleFileListPath, bundleManifestFormat, bundleManifestVersion, readManifest } from './manifest.ts';

const manifest = (): BundleManifest => ({
  format: bundleManifestFormat,
  version: bundleManifestVersion,
  app: { slug: 'app', name: 'App' },
  createdAt: '2026-11-30T10:00:00.000Z',
  scope: { entityType: 'organization', id: 'o1', name: 'Acme' },
  channels: [
    { entityType: 'organization', id: 'o1', name: 'Acme', parentId: null },
    { entityType: 'project', id: 'p1', name: '😀'.repeat(255), parentId: 'o1' },
  ],
  people: [{ id: 'u1', name: 'Ann Smith' }],
  sections: [
    { entityType: 'attachment', version: 1, count: 2, data: ['data/attachment.jsonl'] },
    { entityType: 'task', version: 1, count: 90_000, data: ['data/task-1.jsonl', 'data/task-2.jsonl'], failedRows: 1 },
  ],
  typesLeftOut: [{ entityType: 'label', reason: 'forbidden' }],
  fileList: bundleFileListPath,
  fileCount: 2,
  volumeCount: 1,
});

// The file an import and other tools read first: what a reader accepts, refuses and drops.
describe('readManifest', () => {
  it('reads a manifest of this version, as text or parsed, and drops the fields it does not know', () => {
    const later = { ...manifest(), fromTheFuture: true, sections: [{ ...manifest().sections[0], alsoNew: 1 }, manifest().sections[1]] };
    expect(readManifest(later)).toEqual({ manifest: manifest() });
    expect(readManifest(JSON.stringify(later))).toEqual({ manifest: manifest() });
  });

  it('reads the optional fields of version 1: a subset with or without its type, a table and data only', () => {
    for (const subset of [{ kind: 'selection' as const }, { kind: 'filtered' as const, entityType: 'task' }]) {
      const read = {
        ...manifest(),
        scope: { ...manifest().scope, subset },
        sections: [{ ...manifest().sections[0], table: 'tasks.csv' }],
        dataOnly: true,
      };
      expect(readManifest(JSON.stringify(read))).toEqual({ manifest: read });
    }
  });

  it.each([bundleManifestVersion + 1, 2 ** 60, Number.POSITIVE_INFINITY])('refuses version %d whole, even when its fields would read', (version) => {
    expect(readManifest({ ...manifest(), version })).toEqual({ refusal: 'newer_version' });
  });

  it.each([
    ['another format', { ...manifest(), format: 'app-bundle' }],
    ['no format', { version: bundleManifestVersion }],
    ['text that is no JSON', '{"format":'],
    ['a list', [manifest()]],
  ])('refuses %s as no manifest', (_name, input) => {
    expect(readManifest(input)).toEqual({ refusal: 'not_a_manifest' });
  });

  it.each([
    ['a missing field', (({ volumeCount: _volumeCount, ...rest }) => rest)(manifest()), 'volumeCount'],
    [
      'a data path that leaves the bundle',
      { ...manifest(), sections: [{ ...manifest().sections[0], data: ['../../etc/passwd'] }] },
      'sections.0.data.0',
    ],
    ['an absolute data path', { ...manifest(), sections: [{ ...manifest().sections[0], data: ['/data/a.jsonl'] }] }, 'sections.0.data.0'],
    ['a file list path that leaves the bundle', { ...manifest(), fileList: 'data/../../x' }, 'fileList'],
    [
      'an entity type that is no identifier',
      { ...manifest(), sections: [{ ...manifest().sections[0], entityType: 'any thing' }] },
      'sections.0.entityType',
    ],
  ])('refuses a manifest of this version with %s, naming it', (_name, input, field) => {
    expect(readManifest(input)).toMatchObject({
      refusal: 'invalid',
      issues: [expect.stringMatching(new RegExp(`^${field.replace(/[\\.]/g, '\\$&')}: `))],
    });
  });
});
