// review:unreviewed

import { useOwnsPage } from '~/modules/common/page/tab-sheet-state';
import { MembersTable } from '~/modules/memberships/members-table/members-table';
import { useRouteOrganization } from '~/modules/organization/use-route-organization';

export function OrganizationMembersComponent() {
  const organization = useRouteOrganization();
  return <MembersTable key={organization.id} channel={organization} ownsPage={useOwnsPage()} />;
}
