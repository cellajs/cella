// review:unreviewed

import { getRouteApi, useLocation } from '@tanstack/react-router';
import { Suspense } from 'react';
import { isProduct } from 'shared';
import { getProductModule } from '~/lib/entity-modules';
import { PageSpinner } from '~/modules/common/spinner';
import { linkCodeFrom } from '~/modules/share/link-code';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';

const route = getRouteApi('/share/$tenantId/$entityType');

/**
 * The link code stays in the URL fragment, where a reload finds it.
 * A missing or malformed code, or a type without a visitor view, opens nothing and sends no request.
 */
export function SharePage() {
  const { tenantId, entityType } = route.useParams();
  const linkCode = useLocation({ select: (location) => linkCodeFrom(location.hash) });
  const productType = isProduct(entityType) ? entityType : undefined;
  const View = productType && getProductModule(productType)?.visitorView;

  return (
    <main className="container flex h-dvh flex-col py-6">
      {View && productType && linkCode ? (
        <Suspense fallback={<PageSpinner />}>
          <View key={linkCode} tenantId={tenantId} entityType={productType} linkCode={linkCode} />
        </Suspense>
      ) : (
        <ShareOpensNothing />
      )}
    </main>
  );
}
