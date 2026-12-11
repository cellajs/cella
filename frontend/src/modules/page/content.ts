// review status:unreviewed

import { docsIndex } from 'virtual:docs-frontmatter';
import { type ComponentType, lazy } from 'react';
import { z } from 'zod';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { spyPrefix } from '~/hooks/scroll-spy-store';
import { docComponentModules } from '~/modules/page/doc-components';
import type { DocHeading } from '../../../vite/docs-frontmatter';

export type { DocHeading };

const contentRoot = '/src/content/docs/';

export const docRenderModes = ['default', 'overview', 'nodeOnly'] as const;
export type DocRenderMode = (typeof docRenderModes)[number];

/** `default` is a reading column with the heading aside; `wide` fills the frame without an aside. */
const docLayouts = ['default', 'wide'] as const;
type DocLayout = (typeof docLayouts)[number];

/** Set by the docs build from the review lines of the files that hold a page's body. */
const reviewSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unreviewed') }),
  z.object({ status: z.enum(['partly', 'reviewed']), reviewers: z.array(z.string()).min(1), date: z.string() }),
]);

export type DocReview = z.infer<typeof reviewSchema>;

const frontmatterSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  order: z.number().default(0),
  renderMode: z.enum(docRenderModes).default('default'),
  layout: z.enum(docLayouts).default('default'),
  keywords: z.string().optional(),
  draft: z.boolean().default(false),
  hidden: z.boolean().default(false),
  updatedAt: z.string().optional(),
  review: reviewSchema,
});

const docsTileSchema = z.object({
  label: z.string().min(1),
  description: z.string().optional(),
  /** Internal path (/docs/...) or absolute http(s) URL. */
  to: z.string().min(1),
});

const docsSectionIds = ['apiReference', 'pages', 'links'] as const;

const docsSectionSchema = z.object({ id: z.enum(docsSectionIds), label: z.string().min(1), visible: z.boolean().default(true) });

/** Authored as the frontmatter of the content root's `index.mdx`; tiles and sections render in array order. */
const docsConfigSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  keywords: z.string().optional(),
  tiles: z.array(docsTileSchema).default([]),
  sections: z
    .array(docsSectionSchema)
    .default([])
    .refine((sections) => new Set(sections.map((section) => section.id)).size === sections.length, 'section ids must be unique'),
});

type DocsConfig = z.infer<typeof docsConfigSchema>;
export type DocsTile = z.infer<typeof docsTileSchema>;

const defaultDocsConfig: DocsConfig = {
  title: 'Docs',
  description: undefined,
  keywords: undefined,
  tiles: [],
  sections: [
    { id: 'pages', label: 'Documentation', visible: true },
    { id: 'apiReference', label: 'API reference', visible: true },
    { id: 'links', label: 'Other', visible: true },
  ],
};

/** `id`, `parentId`, `name` and `displayOrder` match the page entity shape the sidebar and tree helpers expect. */
export type DocPage = {
  id: string;
  parentId: string | null;
  name: string;
  description?: string;
  keywords?: string;
  displayOrder: number;
  renderMode: DocRenderMode;
  layout: DocLayout;
  draft: boolean;
  /** Routable but excluded from the sidebar tree and child-page lists. */
  hidden: boolean;
  updatedAt?: string;
  review: DocReview;
  depth: number;
  headings: DocHeading[];
};

/** The page's own spy section, current until the first heading. The slash keeps this id apart from heading slugs. */
export const pageSectionId = 'page/intro';

export function pathToSlug(path: string): string {
  const slug = path
    .slice(contentRoot.length)
    .replace(/\.(md|mdx)$/, '')
    .replace(/(^|\/)index$/, '');
  return slug.replace(/\/$/, '');
}

type DocsIndex = typeof docsIndex;

function parseIndex(index: DocsIndex): { pages: DocPage[]; config: DocsConfig | null } {
  const slugs = new Set<string>();
  const parsed: { slug: string; path: string; meta: z.infer<typeof frontmatterSchema>; headings: DocHeading[] }[] = [];
  let config: DocsConfig | null = null;

  // Reads a build-time index: importing the page modules would pull every page body into this chunk.
  for (const [path, entry] of Object.entries(index)) {
    const slug = pathToSlug(path);
    if (!slug) {
      // Root index holds the global docs config and the /docs landing body.
      const result = docsConfigSchema.safeParse(entry.frontmatter);
      if (!result.success) throw new Error(`Docs content: invalid docs config in ${path}: ${result.error.message}`);
      config = result.data;
      continue;
    }
    if (slugs.has(slug)) throw new Error(`Docs content: duplicate slug "${slug}" (${path}).`);
    const result = frontmatterSchema.safeParse(entry.frontmatter);
    if (!result.success) throw new Error(`Docs content: invalid frontmatter in ${path}: ${result.error.message}`);
    slugs.add(slug);
    const headings = entry.headings.map((heading) => ({ ...heading, id: heading.id.replace(spyPrefix, '') }));
    parsed.push({ slug, path, meta: result.data, headings });
  }

  const pages: DocPage[] = parsed.map(({ slug, meta: { title, order, ...frontmatter }, headings }) => {
    const dir = slug.includes('/') ? slug.slice(0, slug.lastIndexOf('/')) : null;
    const parentId = dir && slugs.has(dir) ? dir : null;
    const depth = slug.split('/').length - 1;
    return { id: slug, parentId, name: title, displayOrder: order, ...frontmatter, depth, headings };
  });
  pages.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));

  return { pages, config };
}

const loadersFrom = (modules: typeof docComponentModules) => new Map(Object.entries(modules).map(([path, loader]) => [pathToSlug(path), loader]));

// The visible list is kept beside the full one so selectors return a stable array between swaps.
const indexState = (pages: DocPage[]) => ({ pages, visiblePages: pages.filter((page) => !page.draft && !page.hidden) });

const initial = parseIndex(docsIndex);
if (!initial.config) console.warn('Docs content: no root index.mdx found; using the default docs config.');

export const docsConfig: DocsConfig = initial.config ?? defaultDocsConfig;

const useDocsIndexStore = create(() => indexState(initial.pages));

let loaders = loadersFrom(docComponentModules);

if (import.meta.hot) {
  import.meta.hot.on('docs:index', (index: DocsIndex) => useDocsIndexStore.setState(indexState(parseIndex(index).pages)));
  // A page added, moved or removed changes the glob: accepting the update here avoids a full reload
  import.meta.hot.accept('~/modules/page/doc-components', (module) => {
    if (module) loaders = loadersFrom(module.docComponentModules);
  });
}

/** Drafts and hidden pages included. */
export const useDocPages = () => useDocsIndexStore((state) => state.pages);

export const useVisibleDocPages = () => useDocsIndexStore((state) => state.visiblePages);

export const useDocPage = (slug: string) => useDocsIndexStore((state) => state.pages.find((page) => page.id === slug));

export const useChildDocPages = (slug: string) =>
  useDocsIndexStore(useShallow((state) => state.visiblePages.filter((page) => page.parentId === slug)));

/** For code outside React: a component uses the hooks above to follow an edit. */
export const getDocPages = () => useDocsIndexStore.getState().pages;

export const getVisibleDocPages = () => useDocsIndexStore.getState().visiblePages;

export const getDocPage = (slug: string): DocPage | undefined => getDocPages().find((page) => page.id === slug);

// Resolved ahead of render: a fresh Suspense boundary commits its fallback for a frame, even on a cached chunk.
const resolvedComponents = new Map<string, ComponentType>();
const lazyComponents = new Map<string, ComponentType>();

export async function ensureDocPageComponent(slug: string): Promise<ComponentType | undefined> {
  const cached = resolvedComponents.get(slug);
  if (cached) return cached;
  const loader = loaders.get(slug);
  if (!loader) return undefined;
  const component = await loader();
  resolvedComponents.set(slug, component);
  return component;
}

/** Without a resolved body, makes a lazy import, kept per slug so its identity holds across renders. */
export function getDocPageComponent(slug: string): ComponentType | null {
  const component = lazyComponents.get(slug) ?? resolvedComponents.get(slug);
  if (component) return component;
  const loader = loaders.get(slug);
  if (!loader) return null;
  const lazyComponent = lazy(async () => ({ default: await loader() }));
  lazyComponents.set(slug, lazyComponent);
  return lazyComponent;
}
