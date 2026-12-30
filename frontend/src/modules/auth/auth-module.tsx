// review:unreviewed

import { InfoIcon } from 'lucide-react';
import { appConfig } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { AlertBanner } from '~/modules/common/alerter/alert-banner';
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
    {
      slot: 'account.settings',
      id: 'sessions',
      label: 'c:sessions',
      order: 20,
      preload: AccountSessionsCard.preload,
      render: () => <AccountSessionsCard />,
    },
    ...(appConfig.enabledAuthMethods.length
      ? [
          {
            slot: 'account.settings',
            id: 'authentication',
            label: 'c:authentication',
            order: 30,
            preload: AccountAuthenticationCard.preload,
            render: () => <AccountAuthenticationCard />,
          } as const,
        ]
      : []),
    ...(appConfig.mode === 'development'
      ? [{ slot: 'public.alerts', id: 'test-credentials', label: 'c:sign_in', render: () => <DevelopmentSignIn /> } as const]
      : []),
  ],
});

function DevelopmentSignIn() {
  return (
    <AlertBanner id="test-credentials" seenIn="public" icon={InfoIcon} className="fixed inset-x-0 bottom-0 z-40 rounded-none border-0 border-t">
      <strong className="mr-2">Sign in as the seeded admin</strong>
      <p>Use the ADMIN_EMAIL address in .env at the repo root. The magic link is printed in the terminal running pnpm dev.</p>
    </AlertBanner>
  );
}
