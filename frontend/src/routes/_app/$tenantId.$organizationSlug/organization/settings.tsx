import { createFileRoute } from '@tanstack/react-router';
import { OrganizationSettingsComponent } from '~/modules/organization/route-components/settings';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/settings')({
  // locked: the tabs arrangement card writes tab hiding; the settings tab itself must stay reachable
  staticData: { navTab: { id: 'settings', label: 'c:settings', description: 'c:tab_settings.text', requires: 'update', locked: true } },
  head: ({ match }) => tabHead(match, cachedOrganizationName(match.context)),
  component: OrganizationSettingsComponent,
});
