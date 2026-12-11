// review status:unreviewed

import { AttachmentsTable } from '~/modules/attachment/table/attachments-table';
import { useRouteOrganization } from '~/modules/organization/use-route-organization';

export function OrganizationAttachmentsComponent() {
  const organization = useRouteOrganization();
  return <AttachmentsTable key={organization.id} channel={organization} />;
}
