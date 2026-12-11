// review status:unreviewed

import type { QueryClient } from '@tanstack/react-query';
import { t } from 'i18next';
import { operationsQueryOptions, schemasQueryOptions } from '~/modules/docs/query';
import type { EnginePage } from '~/modules/docs/search/engine';
import type { DocsSearchClient } from '~/modules/docs/search/types';
import { getDocPage, getVisibleDocPages, pathToSlug } from '~/modules/page/content';

let clientPromise: Promise<DocsSearchClient> | null = null;

// A page edit in development swaps the page index: the next search builds a client from the new index
if (import.meta.hot) {
  import.meta.hot.on('docs:index', () => {
    clientPromise = null;
  });
}

/** Orama and the body-text corpus load on first use. */
export function getDocsSearchClient(queryClient: QueryClient): Promise<DocsSearchClient> {
  clientPromise ??= buildClient(queryClient);
  return clientPromise;
}

/** Ancestor page names, root first. */
function pageBreadcrumbs(slug: string): string[] {
  const crumbs: string[] = [];
  let parentId = getDocPage(slug)?.parentId ?? null;
  while (parentId) {
    const parent = getDocPage(parentId);
    if (!parent) break;
    crumbs.unshift(parent.name);
    parentId = parent.parentId;
  }
  return crumbs;
}

async function buildClient(queryClient: QueryClient): Promise<DocsSearchClient> {
  const [{ createEngine }, { docsSectionsIndex }, operations, schemas] = await Promise.all([
    import('~/modules/docs/search/engine'),
    import('virtual:docs-search-sections'),
    // A cold offline cache degrades to docs-only search; each search retries the API corpus
    queryClient.query(operationsQueryOptions).catch(() => null),
    queryClient.query(schemasQueryOptions).catch(() => null),
  ]);

  const sectionsBySlug = new Map(Object.entries(docsSectionsIndex).map(([path, sections]) => [pathToSlug(path), sections]));
  const pages: EnginePage[] = getVisibleDocPages().map((page) => ({
    slug: page.id,
    title: page.name,
    description: page.description,
    keywords: page.keywords,
    breadcrumbs: pageBreadcrumbs(page.id),
    // h1 duplicates the page title; index depth ≥ 2 like the TOC does.
    headings: page.headings.filter((heading) => heading.depth > 1),
    sections: sectionsBySlug.get(page.id) ?? [],
  }));

  // Tier-1 breadcrumb labels match the sidebar's section rows.
  const breadcrumbLabels = { operations: t('c:operation', { count: 2 }), schemas: t('c:schema', { count: 2 }) };
  const engine = createEngine(pages, operations, schemas, breadcrumbLabels);
  let hasOperations = operations !== null;
  let hasSchemas = schemas !== null;

  return {
    async search(term, scope) {
      hasOperations ||= await addLate(() => queryClient.query(operationsQueryOptions), engine.addOperations);
      hasSchemas ||= await addLate(() => queryClient.query(schemasQueryOptions), engine.addSchemas);
      return engine.search(term, scope);
    },
  };
}

/** Adds a corpus that a cold offline cache lacked when the client was built; returns true once the corpus is in. */
async function addLate<T>(load: () => Promise<T>, add: (items: T) => void) {
  const items = await load().catch(() => null);
  if (items !== null) add(items);
  return items !== null;
}
