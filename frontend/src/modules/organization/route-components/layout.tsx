// review:unreviewed

import { OrganizationPage } from '~/modules/organization/organization-page';
import { useRouteOrganization } from '~/modules/organization/use-route-organization';

export function OrganizationRouteComponent() {
  const organization = useRouteOrganization();
  return <OrganizationPage key={organization.id} organizationId={organization.id} />;
}
