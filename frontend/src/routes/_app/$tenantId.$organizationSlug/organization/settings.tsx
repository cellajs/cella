// review:flipvanhaaren status:reviewed (2026-12-14, 38722a0c)

import { createFileRoute } from '@tanstack/react-router';
import { OrganizationSettingsComponent } from '~/modules/organization/route-components/settings';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/settings')({
  // Locked because the card that hides tabs sits on this tab
  staticData: { navTab: { id: 'settings', label: 'c:settings', description: 'c:tab_settings.text', requires: 'update', locked: true } },
  head: ({ match }) => tabHead(match, cachedOrganizationName(match.context)),
  component: OrganizationSettingsComponent,
});
