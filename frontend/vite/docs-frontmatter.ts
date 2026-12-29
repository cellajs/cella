// review:reviewed by:flipvanhaaren (2026-12-14, c9ea4483)

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import GithubSlugger from 'github-slugger';
import type { Plugin } from 'vite';
import { parse } from 'yaml';
import type { z } from 'zod';
import { type DocFrontmatter, type DocsConfig, docFrontmatterSchema, docsConfigSchema } from '../src/modules/page/docs-schema.ts';
import { createUpdatedAtResolver, type UpdatedAtResolver } from './git-updated-at.ts';
import { type LlmsOptions, type LlmsPage, llmsFiles } from './llms-txt.ts';

const frontmatterVirtualId = 'virtual:docs-frontmatter';
const frontmatterResolvedId = `\0${frontmatterVirtualId}`;

/** Lazy virtual module of page paragraphs keyed to their nearest heading for docs search. */
const sectionsVirtualId = 'virtual:docs-search-sections';
const sectionsResolvedId = `\0${sectionsVirtualId}`;

/** Lazy virtual module of page sizes for the pages table. */
const sizesVirtualId = 'virtual:docs-sizes';
const sizesResolvedId = `\0${sizesVirtualId}`;

/** Per-paragraph cap: keeps the search corpus bounded on prose-heavy pages. */
const maxSectionChars = 500;

/** Matches the rehype-slug prefix configured in vite.config.ts. */
const headingIdPrefix = 'spy-';

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---/;
const fencedCodePattern = /^(```|~~~).*?^\1.*?$/gms;
/** Relative md imports in .mdx wrappers (e.g. `import Content from '../../cella/docs/TESTING.md'`). */
const relativeMarkdownImportPattern = /^import\s[^\n]*?from\s+['"](\.[^'"]+\.md)['"]/gm;

/** A content heading; `id` is the DOM id with its `spy-` prefix, which the page module strips for the hash. */
export interface DocHeading {
  id: string;
  text: string;
  depth: number;
}
/** Who reviewed a page's body, from the review markers of the files that hold it. */
export type DocReview = { status: 'unreviewed' } | { status: 'partly' | 'reviewed'; reviewers: string[]; date: string };
interface DocPageEntry {
  frontmatter: DocFrontmatter;
  review: DocReview;
  headings: DocHeading[];
}
/** `config` is the root `index.mdx`, null without one; `pages` holds every other page by its path. */
export interface DocsIndex {
  config: DocsConfig | null;
  pages: Record<string, DocPageEntry>;
}
/** A plaintext body paragraph anchored to its nearest heading (null = intro before the first). */
export interface DocSection {
  headingId: string | null;
  text: string;
}
/** Markdown characters and whitespace-separated words of a page body and the documents it imports. */
export interface DocSize {
  chars: number;
  words: number;
}

/** Exposes the docs index as virtual modules; with `llms`, it also serves and emits `llms.txt` and page Markdown. */
export function docsFrontmatter(llms?: LlmsOptions): Plugin {
  let contentDir: string;
  let resolver: UpdatedAtResolver | undefined;

  const buildIndex = () => {
    const targets = new Set<string>();
    const entries: (readonly [string, DocPageEntry])[] = [];
    const sectionEntries: (readonly [string, DocSection[]])[] = [];
    const sizeEntries: (readonly [string, DocSize])[] = [];
    const pages: LlmsPage[] = [];
    let config: DocsConfig | null = null;

    for (const file of collectPages(contentDir)) {
      const source = readFileSync(file, 'utf8');
      const imports = importTargets(file, source);
      for (const target of imports) targets.add(target);
      const relative = path.relative(contentDir, file).replaceAll(path.sep, '/');
      const key = `/src/content/docs/${relative}`;
      // Each imported document is read once for the review, the structure, the size and the llms copy.
      const imported = imports.filter((target) => existsSync(target)).map((target) => ({ file: target, source: readFileSync(target, 'utf8') }));
      sizeEntries.push([key, pageSize([source, ...imported.map((entry) => entry.source)])] as const);
      // The root index is the docs config and the landing body, not a page.
      if (/^index\.mdx?$/.test(relative)) {
        config = parseFrontmatter(docsConfigSchema, relative, source);
        continue;
      }

      const frontmatter = parseFrontmatter(docFrontmatterSchema, relative, source);
      // A wrapper page renders an imported repo doc as its body: the doc's edits and review are the page's.
      if (resolver) frontmatter.updatedAt = resolver.resolve([file, ...imports], frontmatter.updatedAt);
      const review = pageReview(imported.length ? imported.map((entry) => entry.source) : [source]);
      const own = extractStructure(source);
      const importedStructures = imported.map((entry) => extractStructure(entry.source, { stripLeadingH1: true }));
      const headings = [...own.headings, ...importedStructures.flatMap((structure) => structure.headings)];
      const sections = [...own.sections, ...importedStructures.flatMap((structure) => structure.sections)];
      entries.push([key, { frontmatter, review, headings }] as const);
      pages.push({ relative, frontmatter, body: pageBody(source), imported });

      // Draft and hidden pages never reach the search corpus.
      if (frontmatter.draft || frontmatter.hidden) continue;
      // Bare anchor ids: consumers navigate via hashes, which drop the DOM prefix.
      const bareSections = sections.map((s) => ({ ...s, headingId: s.headingId ? s.headingId.replace(headingIdPrefix, '') : null }));
      sectionEntries.push([key, bareSections] as const);
    }

    const index: DocsIndex = { config, pages: Object.fromEntries(entries) };
    return { index, sections: Object.fromEntries(sectionEntries), sizes: Object.fromEntries(sizeEntries), pages, targets };
  };

  // One walk serves the three virtual modules and the llms files; a dev rebuild clears the cache.
  let cache: ReturnType<typeof buildIndex> | undefined;
  const indexed = () => {
    cache ??= buildIndex();
    return cache;
  };

  return {
    name: 'docs-frontmatter',
    configResolved(config) {
      contentDir = path.resolve(config.root, 'src/content/docs');
      resolver = createUpdatedAtResolver(contentDir);
    },
    resolveId(id) {
      if (id === frontmatterVirtualId) return frontmatterResolvedId;
      if (id === sectionsVirtualId) return sectionsResolvedId;
      if (id === sizesVirtualId) return sizesResolvedId;
      return undefined;
    },
    load(id) {
      if (id === frontmatterResolvedId) return `export const docsIndex = ${JSON.stringify(indexed().index)};`;
      if (id === sectionsResolvedId) return `export const docsSectionsIndex = ${JSON.stringify(indexed().sections)};`;
      if (id === sizesResolvedId) return `export const docsSizes = ${JSON.stringify(indexed().sizes)};`;
      return undefined;
    },
    // Only a docs config change in the root index.mdx reloads the app: the app reads the config once.
    configureServer(server) {
      if (llms) {
        server.middlewares.use((req, res, next) => {
          const name = decodeURIComponent((req.url ?? '').split('?')[0]).slice(1);
          if (name !== 'llms.txt' && !(name.startsWith('docs/page/') && name.endsWith('.md'))) return next();
          const file = llmsFiles(indexed().pages, llms).get(name);
          if (file === undefined) return next();
          res.setHeader('Content-Type', name.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8');
          res.end(file);
        });
      }

      const initial = indexed();
      let index = JSON.stringify(initial.index);
      let sizes = JSON.stringify(initial.sizes);
      let config = JSON.stringify(initial.index.config);
      // Imported repo docs live outside the frontend root, and bundled dev watches no file of the root: both need an explicit watch.
      server.watcher.add([contentDir, ...initial.targets]);

      // Debounce multi-file reparent bursts so the index never exposes a half-moved tree or sends duplicate updates.
      let rebuildTimer: ReturnType<typeof setTimeout> | null = null;

      const rebuild = () => {
        rebuildTimer = null;
        const previous = cache;
        cache = undefined;
        let next: ReturnType<typeof buildIndex>;
        try {
          next = indexed();
        } catch (error) {
          // Half-typed front matter does not parse yet: the last good index serves until the next save.
          cache = previous;
          server.config.logger.error(`[docs-frontmatter] ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        for (const target of next.targets) {
          if (!initial.targets.has(target)) {
            initial.targets.add(target);
            server.watcher.add(target);
          }
        }
        // Invalidate without a reload: a body edit must not hard-refresh dev.
        const { moduleGraph, hot } = server.environments.client;
        const sectionsMod = moduleGraph.getModuleById(sectionsResolvedId);
        if (sectionsMod) moduleGraph.invalidateModule(sectionsMod);

        const nextSizes = JSON.stringify(next.sizes);
        if (nextSizes !== sizes) {
          sizes = nextSizes;
          const sizesMod = moduleGraph.getModuleById(sizesResolvedId);
          if (sizesMod) moduleGraph.invalidateModule(sizesMod);
          hot.send({ type: 'custom', event: 'docs:sizes', data: next.sizes });
        }

        const serialized = JSON.stringify(next.index);
        if (serialized === index) return;
        index = serialized;
        const mod = moduleGraph.getModuleById(frontmatterResolvedId);
        if (mod) moduleGraph.invalidateModule(mod);
        const nextConfig = JSON.stringify(next.index.config);
        if (nextConfig === config) {
          hot.send({ type: 'custom', event: 'docs:index', data: next.index });
          return;
        }
        config = nextConfig;
        hot.send({ type: 'full-reload' });
      };

      const maybeInvalidate = (file: string) => {
        const isPage = file.startsWith(contentDir) && /\.(md|mdx)$/.test(file);
        const isImportTarget = initial.targets.has(file);
        if (!isPage && !isImportTarget) return;
        if (rebuildTimer) clearTimeout(rebuildTimer);
        rebuildTimer = setTimeout(rebuild, 200);
      };
      server.watcher.on('add', maybeInvalidate);
      server.watcher.on('unlink', maybeInvalidate);
      server.watcher.on('change', maybeInvalidate);
    },
    generateBundle() {
      if (!llms) return;
      for (const [fileName, source] of llmsFiles(indexed().pages, llms)) this.emitFile({ type: 'asset', fileName, source });
    },
  };
}

function collectPages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return collectPages(full);
    return /\.(md|mdx)$/.test(entry.name) ? [full] : [];
  });
}

function importTargets(file: string, source: string): string[] {
  if (!file.endsWith('.mdx')) return [];
  return [...source.matchAll(relativeMarkdownImportPattern)].map((m) => path.resolve(path.dirname(file), m[1]));
}

function pageSize(sources: string[]): DocSize {
  const text = sources.map(pageBody).join('\n').trim();
  return { chars: text.length, words: text ? text.split(/\s+/).length : 0 };
}

function pageBody(source: string): string {
  return source
    .replace(frontmatterPattern, '')
    .replace(/^(import|export)\s.+$/gm, '')
    .replace(/^<[A-Z]\w*\s*\/>$/gm, '');
}

/** Throws on frontmatter that `schema` rejects: a malformed page fails the build. */
function parseFrontmatter<T>(schema: z.ZodType<T>, file: string, source: string): T {
  const match = frontmatterPattern.exec(source);
  const result = schema.safeParse(match ? parse(match[1]) : {});
  if (!result.success) throw new Error(`Docs content: invalid frontmatter in ${file}: ${result.error.message}`);
  return result.data;
}

/** Page `review`: reviewed when every file of its body is, partly when some are, by everyone who reviewed one. */
function pageReview(bodies: string[]): DocReview {
  const stamped = bodies.map(stampedReview).filter((review) => review !== undefined);
  if (!stamped.length) return { status: 'unreviewed' };
  const whole = stamped.length === bodies.length && stamped.every((review) => review.status === 'reviewed');
  const reviewers = [...new Set(stamped.flatMap((review) => review.reviewers))];
  const [date] = stamped
    .map((review) => review.date)
    .sort()
    .reverse();
  return { status: whole ? 'reviewed' : 'partly', reviewers, date };
}

const headingLinePattern = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

/** Lookahead for a list-item start: each bullet indexes as its own section. */
const listItemBoundaryPattern = /\n(?=[ \t]*(?:[-*+]|\d+\.)[ \t])/;

/** A review marker in Markdown or MDX comments once the commit hook stamped it; an unstamped one records no review yet. */
const stampedReviewLinePattern =
  /^(?:<!--|\{\/\*) review:(?<status>partly|reviewed) by:(?<reviewers>[\w-]+(?:,[\w-]+)*) \((?<date>\d{4}-\d{2}-\d{2}), [0-9a-f]{8}\) (?:-->|\*\/\})$/;

/** The stamped review of one file, whose review marker is its first line or the line under its front matter. */
function stampedReview(source: string) {
  const lines = source.split('\n');
  const index = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
  const groups = stampedReviewLinePattern.exec(lines[index] ?? '')?.groups;
  return groups && { status: groups.status, reviewers: groups.reviewers.split(','), date: groups.date };
}

/** Collects page and imported-document structure with a slugger per module, matching rehype-slug. */
export function pageStructure(file: string, source: string): { headings: DocHeading[]; sections: DocSection[] } {
  const own = extractStructure(source);
  const imported = importTargets(file, source)
    .filter((target) => existsSync(target))
    .map((target) => extractStructure(readFileSync(target, 'utf8'), { stripLeadingH1: true }));
  const headings = [...own.headings, ...imported.flatMap((s) => s.headings)];
  const sections = [...own.sections, ...imported.flatMap((s) => s.sections)];
  return { headings, sections };
}

/** Extracts headings and sections through one slugger, which keeps their anchors and duplicate suffixes in step. */
export function extractStructure(source: string, { stripLeadingH1 = false } = {}): { headings: DocHeading[]; sections: DocSection[] } {
  const body = source.replace(frontmatterPattern, '').replace(fencedCodePattern, '');
  const slugger = new GithubSlugger();
  const headings: DocHeading[] = [];
  const sections: DocSection[] = [];
  let currentHeadingId: string | null = null;
  let buffer: string[] = [];
  let firstHeading = true;

  const flush = () => {
    // Split on blank lines first: `toPlainText` collapses whitespace.
    for (const paragraph of buffer.join('\n').split(/\n[ \t]*\n+/)) {
      for (const block of paragraph.split(listItemBoundaryPattern)) {
        const text = toPlainText(block);
        if (text) sections.push({ headingId: currentHeadingId, text: text.slice(0, maxSectionChars) });
      }
    }
    buffer = [];
  };

  for (const line of body.split(/\r?\n/)) {
    const match = headingLinePattern.exec(line);
    if (!match) {
      buffer.push(line);
      continue;
    }
    flush();
    const depth = match[1].length;
    const skip = stripLeadingH1 && firstHeading && depth === 1;
    firstHeading = false;
    if (skip) {
      currentHeadingId = null;
      continue;
    }
    const text = toTextContent(match[2]);
    const id = headingIdPrefix + slugger.slug(text);
    headings.push({ id, text, depth });
    currentHeadingId = id;
  }
  flush();

  return { headings, sections };
}

/** Body markdown to the plain text a reader sees. */
function toPlainText(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, ' ') // html comments
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ') // mdx comments
    .replace(/^(import|export)\s.+$/gm, '') // mdx module lines
    .replace(/<\/?[A-Za-z][^>\n]*>/g, ' ') // jsx/html tags
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links/images → label
    .replace(/`([^`]*)`/g, '$1') // inline code -> content
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // strong -> content
    .replace(/(\*|\b_)(.*?)\1/g, '$2') // emphasis -> content
    .replace(/^[ \t]*([-*+]|\d+\.)[ \t]+/gm, '') // list markers
    .replace(/^[ \t]*>[ \t]?/gm, '') // blockquote markers
    .replace(/^[ \t]*[-:|\s]+$/gm, '') // table separator rows
    .replace(/\|/g, ' ') // table cell pipes
    .replace(/\s+/g, ' ')
    .trim();
}

/** Heading markdown to the text content rehype-slug sees once the markdown compiles. */
function toTextContent(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links/images → label
    .replace(/`([^`]*)`/g, '$1') // inline code -> content
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // strong -> content
    .replace(/(\*|\b_)(.*?)\1/g, '$2') // emphasis -> content
    .trim();
}

/** The docs route that shows a file, identified by its path from the repository: a page's own, or that of the page that imports it. */
export function docRouteOf(contentDir: string, repoRoot: string, file: string): string | undefined {
  const filePath = path.resolve(repoRoot, file);
  const isPage = filePath.startsWith(contentDir + path.sep) && /\.mdx?$/.test(filePath);
  return isPage ? docPageRoute(contentDir, filePath) : repoDocRouteMap(contentDir, repoRoot)[file];
}

/** The `/docs/page` route of a page file; a section's index page routes at the section path. */
function docPageRoute(contentDir: string, file: string): string {
  const page = path.relative(contentDir, file).replaceAll(path.sep, '/');
  return `/docs/page/${page.replace(/\.mdx?$/, '').replace(/\/index$/, '')}`;
}

/** Maps each repo document a wrapper page imports, by repo-relative path, to that page's `/docs/page` route. */
export function repoDocRouteMap(contentDir: string, repoRoot: string): Record<string, string> {
  const routes: Record<string, string> = {};
  for (const file of collectPages(contentDir)) {
    const route = docPageRoute(contentDir, file);
    for (const target of importTargets(file, readFileSync(file, 'utf8'))) {
      routes[path.relative(repoRoot, target).replaceAll(path.sep, '/')] = route;
    }
  }
  return routes;
}
