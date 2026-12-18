// review:unreviewed

import { getRouteApi, useLocation } from '@tanstack/react-router';
import { Suspense } from 'react';
import { isProduct } from 'shared';
import { getProductModule } from '~/lib/entity-modules';
import { PageSpinner } from '~/modules/common/spinner';
import { shareCodeFrom } from '~/modules/share/share-code';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';

const route = getRouteApi('/share/$tenantId/$entityType');

/**
 * The share code stays in the URL fragment, where a reload finds it.
 * A missing or malformed code, or a type without a visitor view, opens nothing and sends no request.
 */
export function SharePage() {
  const { tenantId, entityType } = route.useParams();
  const shareCode = useLocation({ select: (location) => shareCodeFrom(location.hash) });
  const productType = isProduct(entityType) ? entityType : undefined;
  const View = productType && getProductModule(productType)?.visitorView;

  return (
    <main className="container flex h-dvh flex-col py-6">
      {View && productType && shareCode ? (
        <Suspense fallback={<PageSpinner />}>
          <View key={shareCode} tenantId={tenantId} entityType={productType} shareCode={shareCode} />
        </Suspense>
      ) : (
        <ShareOpensNothing />
      )}
    </main>
  );
}
