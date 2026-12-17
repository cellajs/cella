// review:unreviewed

import { appConfig } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { lazyNamed } from '~/utils/lazy-named';

const accountTools = () => import('~/modules/me/account-tools');
const AccountGeneralCard = lazyNamed(accountTools, 'AccountGeneralCard');
const AccountAuthorizedAppsCard = lazyNamed(accountTools, 'AccountAuthorizedAppsCard');
const AccountDeleteCard = lazyNamed(accountTools, 'AccountDeleteCard');

defineFrontendModule({
  name: 'me',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for current user profile, settings, and account management.',
  tools: [
    { slot: 'account.settings', id: 'general', label: 'c:general', order: 10, locked: true, render: () => <AccountGeneralCard /> },
    ...(appConfig.services.oauth.enabled
      ? [
          {
            slot: 'account.settings',
            id: 'authorized-apps',
            label: 'c:authorized_apps',
            order: 40,
            render: () => <AccountAuthorizedAppsCard />,
          } as const,
        ]
      : []),
    {
      slot: 'account.settings',
      id: 'delete-account',
      label: 'c:delete_account',
      order: 90,
      locked: true,
      destructive: true,
      render: () => <AccountDeleteCard />,
    },
  ],
});
