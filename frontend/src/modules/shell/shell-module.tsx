// review:unreviewed

import { InfoIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { memoryBoot } from '~/lib/memory-boot';
import { defineFrontendModule } from '~/lib/module';
import { AlertBanner } from '~/modules/common/alerter/alert-banner';

function PrereleaseNotice() {
  const { t } = useTranslation();
  return (
    <AlertBanner id="prerelease" icon={InfoIcon} className="rounded-none border-0 border-b">
      <strong className="mr-2">{t('about:prerelease')}</strong>
      {t('c:experiment_notice.text')}
    </AlertBanner>
  );
}

defineFrontendModule({
  name: 'shell',
  maintainer: 'cella',
  packages: ['frontend'],
  description:
    'What main.tsx and the layout routes mount or start: the root, the app, embed and public layouts, the app router, the reload prompt, the theme and the observers of the on-screen keyboard.',
  tools:
    appConfig.mode === 'production' && !memoryBoot
      ? [{ slot: 'app.alerts', id: 'prerelease', label: 'about:prerelease', render: () => <PrereleaseNotice /> }]
      : [],
});
