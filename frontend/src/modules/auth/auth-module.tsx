// review status:unreviewed

import { appConfig } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { lazyNamed } from '~/utils/lazy-named';

const securityCards = () => import('~/modules/auth/account/account-security-cards');
const AccountSessionsCard = lazyNamed(securityCards, 'AccountSessionsCard');
const AccountAuthenticationCard = lazyNamed(securityCards, 'AccountAuthenticationCard');

defineFrontendModule({
  name: 'auth',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description:
    'Authentication UI supporting multiple sign-in methods, including magic links, passkeys and institution sign-in, with the sessions and sign-in methods of the account page.',
  tools: [
    { slot: 'account.settings', id: 'sessions', label: 'c:sessions', order: 20, render: () => <AccountSessionsCard /> },
    ...(appConfig.enabledAuthMethods.length
      ? [
          {
            slot: 'account.settings',
            id: 'authentication',
            label: 'c:authentication',
            order: 30,
            render: () => <AccountAuthenticationCard />,
          } as const,
        ]
      : []),
  ],
});
