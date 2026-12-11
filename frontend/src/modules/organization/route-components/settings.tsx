// review status:unreviewed

import { ChannelSettingsPage } from '~/modules/entities/channel-settings-page';
import { useRouteOrganization } from '~/modules/organization/use-route-organization';

export function OrganizationSettingsComponent() {
  const organization = useRouteOrganization();
  return <ChannelSettingsPage entity={organization} />;
}
