// review status:unreviewed

import { getRouteApi } from '@tanstack/react-router';
import { Suspense } from 'react';
import { SlotTabHost } from '~/modules/common/page/slot-tab-host';
import { PageSpinner } from '~/modules/common/spinner';
import { useRouteOrganization } from '~/modules/organization/use-route-organization';

const orgToolApi = getRouteApi('/_app/$tenantId/$organizationSlug/organization/$tool');

export function OrganizationToolComponent() {
  const organization = useRouteOrganization();
  const { tool } = orgToolApi.useParams();
  return (
    <Suspense fallback={<PageSpinner />}>
      <SlotTabHost slot="organization.tabs" toolId={tool} context={organization} />
    </Suspense>
  );
}
