// review:reviewed by:flipvanhaaren (2026-12-14, 7aa16d5a)

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { isRecord } from 'shared/utils/as-record';
import { parseJson } from 'shared/utils/parse-json';
import type { Plugin } from 'vite';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import {
  type OpenedBlock,
  openRequestSchema,
  type SaveResponse,
  saveRequestSchema,
  type UndoResponse,
  undoRequestSchema,
} from '../src/modules/page/inline-editor/doc-blocks.ts';
import type { DocEditOps } from '../src/modules/page/utils/edit-doc-page.ts';
import { docPageRoute, repoDocRouteMap } from './docs-frontmatter.ts';
import { linksToAnchor } from './docs-links.ts';
import { fileOfRef, findBlock } from './docs-markdown.ts';
import { saveEdit, undoEdit } from './docs-save.ts';

/** Same delimiter as the read-side index in `docs-frontmatter.ts`. */
const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---/;

const markdownExtensions = ['.md', '.mdx'] as const;

/** Resolves a slug to `<slug>.md(x)`, else `<slug>/index.md(x)` (directory page), else null. */
export function resolveSlugPath(contentDir: string, slug: string): string | null {
  const rel = slug.split('/').join(path.sep);
  const candidates = [
    ...markdownExtensions.map((ext) => path.join(contentDir, rel + ext)),
    ...markdownExtensions.map((ext) => path.join(contentDir, rel, `index${ext}`)),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function isIndexFile(file: string): boolean {
  return /(^|[\\/])index\.mdx?$/.test(file);
}

/** Merges `patch` into the source's YAML frontmatter, adding a block when missing; `undefined` values are skipped. */
export function applyFrontmatter(source: string, patch: Record<string, unknown>): string {
  const match = frontmatterPattern.exec(source);
  const current: unknown = match ? parse(match[1]) : null;
  const next: Record<string, unknown> = isRecord(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) next[key] = value;
  }
  const block = `---\n${stringify(next)}---\n`;
  if (!match) return `${block}\n${source}`;
  return block + source.slice(match[0].length).replace(/^\r?\n/, '\n');
}

function parentOf(slug: string): string | null {
  const idx = slug.lastIndexOf('/');
  return idx === -1 ? null : slug.slice(0, idx);
}

/** A relative import of an .mdx page, such as `import Content from '../../cella/docs/TESTING.md'`. */
const relativeImportPattern = /^(import\s[^\n]*?from\s+['"])(\.[^'"]+)(['"])/gm;

/** Repoints a moved .mdx page's relative imports; `relocate` maps an imported file that moved along to its new path. */
function rebaseImports(newPath: string, oldPath: string, relocate: (target: string) => string = (target) => target) {
  if (path.extname(newPath) !== '.mdx') return;
  const source = readFileSync(newPath, 'utf8');
  const rebased = source.replace(relativeImportPattern, (_match, head: string, specifier: string, tail: string) => {
    const target = relocate(path.resolve(path.dirname(oldPath), specifier));
    const relative = path.relative(path.dirname(newPath), target).replaceAll(path.sep, '/');
    return `${head}${relative.startsWith('.') ? relative : `./${relative}`}${tail}`;
  });
  if (rebased !== source) writeFileSync(newPath, rebased, 'utf8');
}

/** Moves a page under `newParentId` (the root when null) and returns its new file path. */
function reparent(contentDir: string, slug: string, newParentId: string | null): string {
  const srcPath = resolveSlugPath(contentDir, slug);
  if (!srcPath) throw new Error(`Unknown page: ${slug}`);

  // A leaf parent (`p.md`) becomes a directory page (`p/index.md`) to hold the moved page.
  if (newParentId) {
    const parentPath = resolveSlugPath(contentDir, newParentId);
    if (!parentPath) throw new Error(`Unknown parent page: ${newParentId}`);
    if (!isIndexFile(parentPath)) {
      const parentDir = path.join(contentDir, newParentId.split('/').join(path.sep));
      mkdirSync(parentDir, { recursive: true });
      const promoted = path.join(parentDir, `index${path.extname(parentPath)}`);
      renameSync(parentPath, promoted);
      rebaseImports(promoted, parentPath);
    }
  }

  const destParentDir = newParentId ? path.join(contentDir, newParentId.split('/').join(path.sep)) : contentDir;
  const base = slug.split('/').pop() as string;
  const ext = path.extname(srcPath);

  if (isIndexFile(srcPath)) {
    const srcDir = path.dirname(srcPath);
    const destDir = path.join(destParentDir, base);
    mkdirSync(path.dirname(destDir), { recursive: true });
    renameSync(srcDir, destDir);
    const relocate = (target: string) => {
      const inside = path.relative(srcDir, target);
      return inside.startsWith('..') || path.isAbsolute(inside) ? target : path.join(destDir, inside);
    };
    for (const file of readdirSync(destDir, { recursive: true, encoding: 'utf8' })) {
      rebaseImports(path.join(destDir, file), path.join(srcDir, file), relocate);
    }
    return path.join(destDir, `index${ext}`);
  }

  mkdirSync(destParentDir, { recursive: true });
  const destPath = path.join(destParentDir, `${base}${ext}`);
  renameSync(srcPath, destPath);
  rebaseImports(destPath, srcPath);
  return destPath;
}

/** Moves a page when `ops` changes its parent, writes its frontmatter and `updatedAt`, and returns its file path. */
export function editDocPage(contentDir: string, slug: string, ops: DocEditOps, now: string): string {
  let filePath = resolveSlugPath(contentDir, slug);
  if (!filePath) throw new Error(`Unknown page: ${slug}`);

  if (ops.parentId !== undefined && ops.parentId !== parentOf(slug)) {
    filePath = reparent(contentDir, slug, ops.parentId);
  }

  const patch: Record<string, unknown> = { updatedAt: now };
  if (ops.title !== undefined) patch.title = ops.title;
  if (ops.renderMode !== undefined) patch.renderMode = ops.renderMode;
  if (ops.draft !== undefined) patch.draft = ops.draft;
  if (ops.displayOrder !== undefined) patch.order = ops.displayOrder;

  writeFileSync(filePath, applyFrontmatter(readFileSync(filePath, 'utf8'), patch), 'utf8');
  return filePath;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const loopbackAddresses = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

/**
 * Another site can post a plain body to a local server: only the app's own page sends JSON from the same origin. With
 * `DEV_HOST` set the network reaches the server too, and a script there can send any header.
 */
export function requireOwnPage({ headers, socket }: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }) {
  const isOwnPage = headers['sec-fetch-site'] === 'same-origin' && !!headers['content-type']?.startsWith('application/json');
  if (!isOwnPage) throw new Error('Docs are edited from the app itself');
  if (!loopbackAddresses.includes(socket.remoteAddress ?? '')) throw new Error('Docs are edited on the machine that runs the dev server');
}

const pageEditSchema = z.object({
  slug: z.string().min(1),
  ops: z.object({
    title: z.string().optional(),
    renderMode: z.enum(['default', 'overview', 'nodeOnly']).optional(),
    draft: z.boolean().optional(),
    displayOrder: z.number().optional(),
    parentId: z.string().nullable().optional(),
  }) satisfies z.ZodType<DocEditOps>,
});

/** Saves of which the replaced text is kept: each holds two copies of a file. */
const maxUndos = 20;

/** Adds the dev-only endpoints behind the pages table (`/__docs-edit`) and, with `pageEditor`, the in-page editor (`open`, `save` and `undo` below it). */
export function docsEditor({ repoRoot, pageEditor }: { repoRoot: string; pageEditor: boolean }): Plugin {
  let contentDir: string;
  /** The text before and after each save, by its version. */
  const undos = new Map<string, { file: string; previous: string; next: string }>();

  /** The absolute path and the docs route of a page or a document a page imports. */
  const sourceOf = (file: string): { filePath: string; route: string } => {
    const filePath = path.resolve(repoRoot, file);
    const isPage = filePath.startsWith(contentDir + path.sep) && markdownExtensions.some((extension) => filePath.endsWith(extension));
    const route = isPage ? docPageRoute(contentDir, filePath) : repoDocRouteMap(contentDir, repoRoot)[file];
    if (!route) throw new Error(`Not a docs file: ${file}`);
    return { filePath, route };
  };

  const openBlock = (body: unknown): OpenedBlock => {
    const { ref } = openRequestSchema.parse(body);
    const file = fileOfRef(ref);
    if (!file) throw new Error('Not a docs block');
    const base = readFileSync(sourceOf(file).filePath, 'utf8');
    const found = findBlock(ref, base);
    if (!found) throw new Error(`This text just changed in ${file}. Try again once the page shows it.`);
    return { target: { file, base, start: found.start, end: found.end }, block: found.block };
  };

  const saveBlocks = (body: unknown): SaveResponse => {
    const request = saveRequestSchema.parse(body);
    const { file } = request.target;
    const { filePath, route } = sourceOf(file);
    const previous = readFileSync(filePath, 'utf8');
    const { response, next } = saveEdit(previous, request, (anchor) => linksToAnchor(repoRoot, file, anchor, route));
    if (response.status === 'saved' && next !== undefined) {
      writeFileSync(filePath, next, 'utf8');
      undos.set(response.version, { file, previous, next });
      const [oldest] = undos.keys();
      if (undos.size > maxUndos && oldest) undos.delete(oldest);
    }
    return response;
  };

  const undoSave = (body: unknown): UndoResponse => {
    const undo = undos.get(undoRequestSchema.parse(body).version);
    if (!undo) throw new Error('The dev server no longer holds the text from before this save');
    const { filePath } = sourceOf(undo.file);
    writeFileSync(filePath, undoEdit(readFileSync(filePath, 'utf8'), undo.previous, undo.next), 'utf8');
    return { file: undo.file };
  };

  const editPage = (body: unknown) => {
    const { slug, ops } = pageEditSchema.parse(body);
    // Guard against path escapes: slugs are content-root relative.
    if (slug.includes('..') || (typeof ops.parentId === 'string' && ops.parentId.includes('..'))) throw new Error('Invalid slug');
    editDocPage(contentDir, slug, ops, new Date().toISOString());
    return { ok: true };
  };

  return {
    name: 'docs-editor',
    apply: 'serve',
    configResolved(config) {
      contentDir = path.resolve(config.root, 'src/content/docs');
    },
    configureServer(server) {
      const answer = (route: string, handle: (body: unknown) => object) => {
        server.middlewares.use(route, async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
          if (req.method !== 'POST') return next();
          let status = 200;
          let result: object;
          try {
            requireOwnPage(req);
            result = handle(parseJson(await readBody(req)));
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            server.config.logger.error(`[docs-editor] ${message}`);
            status = 400;
            result = { error: message };
          }
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(result));
        });
      };
      // Connect matches by prefix: the longer routes come first.
      if (pageEditor) {
        answer('/__docs-edit/open', openBlock);
        answer('/__docs-edit/save', saveBlocks);
        answer('/__docs-edit/undo', undoSave);
      }
      answer('/__docs-edit', editPage);
    },
  };
}
