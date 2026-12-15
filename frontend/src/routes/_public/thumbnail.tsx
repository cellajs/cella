// review:reviewed by:flipvanhaaren (2026-12-14, d371f4dd)

import { createFileRoute, notFound } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { ThumbnailPage } from '~/modules/common/thumbnail-page';
import { thumbnailSearchSchema } from '~/modules/marketing/search-params-schemas';

/** The link preview's composition, for `pnpm cella shoot` to capture. */
export const Route = createFileRoute('/_public/thumbnail')({
  validateSearch: thumbnailSearchSchema,
  beforeLoad: () => {
    if (appConfig.mode !== 'development') throw notFound();
  },
  component: ThumbnailPage,
});
