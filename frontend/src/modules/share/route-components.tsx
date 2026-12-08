import { getRouteApi, useLocation } from '@tanstack/react-router';
import { Suspense } from 'react';
import { isProduct } from 'shared';
import { getVisitorView } from '~/lib/entity-modules';
import { PageSpinner } from '~/modules/common/spinner';
import { shareCodeFrom } from '~/modules/share/share-code';
import { ShareOpensNothing } from '~/modules/share/share-opens-nothing';

const route = getRouteApi('/share/$tenantId/$entityType');

/**
 * A share link's page, signed out and signed in alike: the visitor view the row's type registers, given the code from
 * the fragment, which stays in the address for a reload. A type without a view and a missing or malformed code open
 * nothing, without a request.
 */
export function SharePage() {
  const { tenantId, entityType } = route.useParams();
  const shareCode = useLocation({ select: (location) => shareCodeFrom(location.hash) });
  const View = isProduct(entityType) ? getVisitorView(entityType) : undefined;

  return (
    <main className="container flex h-dvh flex-col py-6">
      {View && shareCode ? (
        <Suspense fallback={<PageSpinner />}>
          <View key={shareCode} tenantId={tenantId} shareCode={shareCode} />
        </Suspense>
      ) : (
        <ShareOpensNothing />
      )}
    </main>
  );
}
