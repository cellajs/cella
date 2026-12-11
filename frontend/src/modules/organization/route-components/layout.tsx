// review status:unreviewed

import { Suspense } from 'react';
import { PageSpinner } from '~/modules/common/spinner';
import { OrganizationPage } from '~/modules/organization/organization-page';
import { useRouteOrganization } from '~/modules/organization/use-route-organization';

export function OrganizationRouteComponent() {
  const organization = useRouteOrganization();
  return (
    <Suspense fallback={<PageSpinner />}>
      <OrganizationPage key={organization.id} organizationId={organization.id} tenantId={organization.tenantId} />
    </Suspense>
  );
}
