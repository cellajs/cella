// review status:unreviewed

import { createFileRoute } from '@tanstack/react-router';
import { DocsLandingPage } from '~/modules/docs/docs-landing-page';
import { docsConfig, ensureDocPageComponent } from '~/modules/page/content';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/docs/')({
  loader: async () => {
    await ensureDocPageComponent('');
  },
  head: () => pageHead(docsConfig.title, docsConfig.description),
  component: DocsLandingPage,
});
