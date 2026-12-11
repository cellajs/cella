// review status:unreviewed

import { getRouteApi } from '@tanstack/react-router';
import { ViewPage } from '~/modules/page/view-page';

const docsPageApi = getRouteApi('/_public/docs/page/$');

export function DocsPageComponent() {
  const { _splat } = docsPageApi.useParams();
  const slug = _splat ?? '';
  return <ViewPage key={slug} slug={slug} />;
}
