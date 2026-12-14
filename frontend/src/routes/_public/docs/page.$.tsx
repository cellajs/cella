// review:flipvanhaaren status:reviewed (2026-12-14, 2cfa5d5f)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { DocsPageComponent } from '~/modules/docs/route-components';
import { ensureDocPageComponent, getDocPage } from '~/modules/page/content';
import { RouteNotFoundComponent } from '~/routes/-route-utils';
import { pageHead } from '~/utils/app-title';

/** The splat param is the page slug, which may contain slashes. */
export const Route = createFileRoute('/_public/docs/page/$')({
  // Resolve code-split MDX before mount to avoid a fallback flash.
  loader: async ({ params }) => {
    await ensureDocPageComponent(params._splat ?? '');
  },
  head: ({ params }) => {
    const page = getDocPage(params._splat ?? '');
    return pageHead(page?.name ?? i18n.t('c:docs'), page?.description);
  },
  // The page throws `notFound()` for an unknown slug; declared here, the notice renders inside the docs layout
  notFoundComponent: RouteNotFoundComponent,
  component: DocsPageComponent,
});
