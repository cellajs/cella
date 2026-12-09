import { describe, expect, it } from 'vitest';
import type { BundleManifest } from './manifest.ts';
import { bundleReadme } from './readme.ts';

const manifest = (changes: Partial<BundleManifest> = {}): BundleManifest => ({
  format: 'bundle-manifest',
  version: 2,
  app: { slug: 'acme', name: 'Acme' },
  createdAt: '2026-12-01T09:41:07.000+01:00',
  scope: { entityType: 'project', id: 'p1', name: 'Website' },
  channels: [{ entityType: 'project', id: 'p1', name: 'Website', parentId: null }],
  people: [],
  sections: [
    { entityType: 'task', version: 1, count: 2, data: ['data/task.jsonl'], table: 'tasks.csv' },
    { entityType: 'label', version: 1, count: 1, data: ['data/label.jsonl'] },
    { entityType: 'attachment', version: 1, count: 0, data: [] },
  ],
  typesLeftOut: [],
  fileList: 'data/files.jsonl',
  fileCount: 0,
  volumeCount: 1,
  ...changes,
});

// The readme is the first file a person or an agent opens in the zip: a stored name must show as plain text.
describe('bundleReadme', () => {
  it('writes a name as plain text, on one line', () => {
    const scope = { entityType: 'project', id: 'p1', name: '# <img src=x onerror=alert(1)>\n[x](javascript:alert(1))' };
    expect(bundleReadme(manifest({ scope }), []).split('\n')[0]).toBe('# \\# \\<img src=x onerror=alert(1)> \\[x\\](javascript:alert(1))');
  });

  it('drops the controls that show a name as other text, and names the scope by its id when nothing is left', () => {
    const reversed = bundleReadme(manifest({ scope: { entityType: 'project', id: 'p1', name: 'Invoice \u202Egpj.exe' } }), []);
    expect(reversed.split('\n')[0]).toBe('# Invoice gpj.exe');
    const empty = bundleReadme(manifest({ scope: { entityType: 'project', id: 'p1', name: ' \n\t \u202E' } }), []);
    expect(empty.split('\n')[0]).toBe('# project p1');
    expect(empty).toContain('an export of the project p1 from Acme');
  });
});
