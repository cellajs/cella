// review:flipvanhaaren status:reviewed (2026-12-12, 562035b6)

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const contentRoot = path.dirname(fileURLToPath(import.meta.url));

function collectPages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectPages(full);
    return /\.(md|mdx)$/.test(entry.name) ? [full] : [];
  });
}

// Guards relative imports in docs wrappers with a fast, local check. The `frontend-build` CI job
// catches the same breakage, but only after a full production build.
describe('docs content wrapper imports', () => {
  it('every relative import in a docs page resolves to an existing file', () => {
    // Only .mdx pages can have real imports (.md compiles as plain markdown), and
    // fenced code blocks may contain example import statements. Skip both.
    const pages = collectPages(contentRoot).filter((p) => p.endsWith('.mdx'));
    expect(pages.length).toBeGreaterThan(0);

    const broken: string[] = [];
    for (const page of pages) {
      const source = readFileSync(page, 'utf8').replace(/^```.*?^```/gms, '');
      for (const match of source.matchAll(/^import\s[^\n]*?from\s+['"]([^'"]+)['"]/gm)) {
        const specifier = match[1];
        if (!specifier.startsWith('.')) continue;
        if (!existsSync(path.resolve(path.dirname(page), specifier))) {
          broken.push(`${path.relative(contentRoot, page)} → ${specifier}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
