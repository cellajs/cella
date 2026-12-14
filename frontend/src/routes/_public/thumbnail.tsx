// review:flipvanhaaren status:reviewed (2026-12-14, d371f4dd)

import { createFileRoute, notFound } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { thumbnailSearchSchema } from '~/modules/common/search-params-schemas';
import { ThumbnailPage } from '~/modules/common/thumbnail-page';

/** The link preview's composition, for `pnpm cella shoot` to capture. */
export const Route = createFileRoute('/_public/thumbnail')({
  validateSearch: thumbnailSearchSchema,
  beforeLoad: () => {
    if (appConfig.mode !== 'development') throw notFound();
  },
  component: ThumbnailPage,
});
