// review:reviewed by:flipvanhaaren (2026-12-14, 38722a0c)

import { createFileRoute } from '@tanstack/react-router';
import { SettingsIcon } from 'lucide-react';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { OrganizationSettingsComponent } from '~/modules/organization/route-components/settings';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/@{$organizationSlug}/organization/settings')({
  // Locked because the card that hides tabs sits on this tab
  staticData: {
    navTab: { id: 'settings', label: 'c:settings', description: 'c:tab_settings.text', requires: 'update', locked: true, icon: SettingsIcon },
  },
  head: ({ match }) => tabHead(match, cachedChannelName('organization', match.context.organizationId)),
  component: OrganizationSettingsComponent,
});
