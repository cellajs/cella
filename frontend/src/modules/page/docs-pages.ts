// review:unreviewed

import { docsIndex } from 'virtual:docs-frontmatter';
import { type ComponentType, lazy } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { spyPrefix } from '~/hooks/scroll-spy';
import { docComponentModules } from '~/modules/page/doc-components';
import type { DocFrontmatter, DocsConfig } from '~/modules/page/docs-schema';
import type { DocHeading, DocReview, DocsIndex } from '../../../vite/docs-frontmatter';

export type { DocHeading, DocReview };

const contentRoot = '/src/content/docs/';

const defaultDocsConfig: DocsConfig = {
  title: 'Docs',
  description: undefined,
  tiles: [],
  sections: [
    { id: 'pages', label: 'Documentation', visible: true },
    { id: 'apiReference', label: 'API reference', visible: true },
    { id: 'links', label: 'Other', visible: true },
  ],
};

/** `id`, `parentId`, `name` and `displayOrder` match the page entity shape the sidebar and tree helpers expect. */
export interface DocPage extends Omit<DocFrontmatter, 'title' | 'order'> {
  id: string;
  parentId: string | null;
  name: string;
  displayOrder: number;
  review: DocReview;
  depth: number;
  headings: DocHeading[];
}

/** The page's own spy section, current until the first heading. The slash keeps this id apart from heading slugs. */
export const pageSectionId = 'page/intro';

export function pathToSlug(path: string): string {
  const slug = path
    .slice(contentRoot.length)
    .replace(/\.(md|mdx)$/, '')
    .replace(/(^|\/)index$/, '');
  return slug.replace(/\/$/, '');
}

/** Reads a build-time index: importing the page modules would pull every page body into this chunk. */
function toDocPages(index: DocsIndex): DocPage[] {
  const slugs = new Set<string>();
  for (const path of Object.keys(index.pages)) {
    const slug = pathToSlug(path);
    if (slugs.has(slug)) throw new Error(`Docs content: duplicate slug "${slug}" (${path}).`);
    slugs.add(slug);
  }

  const pages = Object.entries(index.pages).map(([path, { frontmatter, review, headings }]): DocPage => {
    const { title, order, ...meta } = frontmatter;
    const slug = pathToSlug(path);
    const dir = slug.includes('/') ? slug.slice(0, slug.lastIndexOf('/')) : null;
    return {
      ...meta,
      id: slug,
      parentId: dir && slugs.has(dir) ? dir : null,
      name: title,
      displayOrder: order,
      review,
      depth: slug.split('/').length - 1,
      headings: headings.map((heading) => ({ ...heading, id: heading.id.replace(spyPrefix, '') })),
    };
  });
  return pages.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
}

const loadersFrom = (modules: typeof docComponentModules) => new Map(Object.entries(modules).map(([path, loader]) => [pathToSlug(path), loader]));

// The visible list is kept beside the full one so selectors return a stable array between swaps.
const indexState = (pages: DocPage[]) => ({ pages, visiblePages: pages.filter((page) => !page.draft && !page.hidden) });

if (!docsIndex.config) console.warn('Docs content: no root index.mdx found; using the default docs config.');

export const docsConfig: DocsConfig = docsIndex.config ?? defaultDocsConfig;

const useDocsIndexStore = create(() => indexState(toDocPages(docsIndex)));

let loaders = loadersFrom(docComponentModules);

if (import.meta.hot) {
  import.meta.hot.on('docs:index', (index: DocsIndex) => useDocsIndexStore.setState(indexState(toDocPages(index))));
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
