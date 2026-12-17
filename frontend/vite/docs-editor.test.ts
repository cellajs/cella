// review:unreviewed

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { applyFrontmatter, editDocPage, requireOwnPage, resolveSlugPath } from './docs-editor.ts';

const editedAt = '2026-07-07T00:00:00.000Z';

describe('requireOwnPage', () => {
  const ownPage = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

  it.each([
    ['another site', { ...ownPage, 'sec-fetch-site': 'cross-site' }, '127.0.0.1', 'from the app itself'],
    ['a plain form post', { ...ownPage, 'content-type': 'text/plain' }, '127.0.0.1', 'from the app itself'],
    ['a script on the network that sends the headers of the page', ownPage, '192.168.1.20', 'on the machine that runs'],
  ])('refuses %s', (_name, headers, remoteAddress, message) => {
    expect(() => requireOwnPage({ headers, socket: { remoteAddress } })).toThrow(message);
  });

  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('takes the page at %s', (remoteAddress) => {
    expect(() => requireOwnPage({ headers: ownPage, socket: { remoteAddress } })).not.toThrow();
  });
});

describe('applyFrontmatter', () => {
  it('merges keys and preserves the body', () => {
    const src = '---\ntitle: Old\norder: 1\n---\n\n# Body\n\ntext\n';
    const out = applyFrontmatter(src, { title: 'New', updatedAt: editedAt });
    const fm = parse(out.split('---')[1]) as Record<string, unknown>;
    expect(fm).toMatchObject({ title: 'New', order: 1, updatedAt: editedAt });
    expect(out).toContain('# Body\n\ntext\n');
  });

  it('ignores undefined patch values', () => {
    const out = applyFrontmatter('---\ntitle: Keep\n---\nbody', { title: undefined, draft: true });
    const fm = parse(out.split('---')[1]) as Record<string, unknown>;
    expect(fm).toEqual({ title: 'Keep', draft: true });
  });

  it('adds a frontmatter block when the file has none', () => {
    const out = applyFrontmatter('# Just a body\n', { title: 'Added' });
    expect(out.startsWith('---\n')).toBe(true);
    expect(out).toContain('# Just a body');
  });
});

describe('file operations', () => {
  let contentDir: string;

  beforeEach(() => {
    contentDir = mkdtempSync(path.join(tmpdir(), 'docs-editor-'));
    mkdirSync(path.join(contentDir, 'architecture'), { recursive: true });
    writeFileSync(path.join(contentDir, 'architecture', 'index.md'), '---\ntitle: Architecture\norder: 0\n---\nbody\n');
    writeFileSync(path.join(contentDir, 'architecture', 'overview.md'), '---\ntitle: Overview\norder: 1\n---\nbody\n');
    writeFileSync(path.join(contentDir, 'guides.md'), '---\ntitle: Guides\norder: 2\n---\nbody\n');
  });

  afterEach(() => rmSync(contentDir, { recursive: true, force: true }));

  it('resolves leaf and directory-page slugs', () => {
    expect(resolveSlugPath(contentDir, 'guides')).toBe(path.join(contentDir, 'guides.md'));
    expect(resolveSlugPath(contentDir, 'architecture')).toBe(path.join(contentDir, 'architecture', 'index.md'));
    expect(resolveSlugPath(contentDir, 'architecture/overview')).toBe(path.join(contentDir, 'architecture', 'overview.md'));
    expect(resolveSlugPath(contentDir, 'missing')).toBeNull();
  });

  it('rewrites frontmatter fields and stamps updatedAt', () => {
    editDocPage(contentDir, 'guides', { title: 'Guides!', renderMode: 'overview', draft: true, displayOrder: 5 }, editedAt);
    const fm = parse(readFileSync(path.join(contentDir, 'guides.md'), 'utf8').split('---')[1]) as Record<string, unknown>;
    expect(fm).toMatchObject({ title: 'Guides!', renderMode: 'overview', draft: true, order: 5, updatedAt: editedAt });
  });

  it('reparents a leaf page by moving its file into the target directory', () => {
    editDocPage(contentDir, 'guides', { parentId: 'architecture' }, editedAt);
    expect(existsSync(path.join(contentDir, 'guides.md'))).toBe(false);
    expect(existsSync(path.join(contentDir, 'architecture', 'guides.md'))).toBe(true);
  });

  it('reparents a directory page by moving its whole subtree', () => {
    editDocPage(contentDir, 'architecture', { parentId: 'guides' }, editedAt);
    expect(existsSync(path.join(contentDir, 'guides', 'index.md'))).toBe(true); // promoted
    expect(existsSync(path.join(contentDir, 'guides', 'architecture', 'index.md'))).toBe(true);
    expect(existsSync(path.join(contentDir, 'guides', 'architecture', 'overview.md'))).toBe(true);
    expect(existsSync(path.join(contentDir, 'architecture'))).toBe(false);
  });

  it('keeps every relative import of a moved page pointing at the same file', () => {
    mkdirSync(path.join(contentDir, 'assets'));
    writeFileSync(path.join(contentDir, 'assets', 'DOC.md'), '# Doc\n');
    writeFileSync(path.join(contentDir, 'architecture', 'part.md'), '# Part\n');
    writeFileSync(path.join(contentDir, 'howto.mdx'), "---\ntitle: How to\n---\n\nimport Content from './assets/DOC.md';\n\n<Content />\n");
    writeFileSync(
      path.join(contentDir, 'architecture', 'deep.mdx'),
      "---\ntitle: Deep\n---\n\nimport Doc from '../assets/DOC.md';\nimport Part from './part.md';\n",
    );

    editDocPage(contentDir, 'howto', { parentId: 'architecture' }, editedAt);
    editDocPage(contentDir, 'architecture', { parentId: 'guides' }, editedAt);

    const unresolved = ['guides/architecture/howto.mdx', 'guides/architecture/deep.mdx'].flatMap((file) => {
      const filePath = path.join(contentDir, file);
      const specifiers = [...readFileSync(filePath, 'utf8').matchAll(/from '(\.[^']+)'/g)].map((match) => match[1]);
      return specifiers
        .filter((specifier) => !existsSync(path.resolve(path.dirname(filePath), specifier)))
        .map((specifier) => `${file}: ${specifier}`);
    });
    expect(unresolved).toEqual([]);
  });

  it('reparents to the root when parentId is null', () => {
    editDocPage(contentDir, 'architecture/overview', { parentId: null }, editedAt);
    expect(existsSync(path.join(contentDir, 'overview.md'))).toBe(true);
    expect(existsSync(path.join(contentDir, 'architecture', 'overview.md'))).toBe(false);
  });
});
