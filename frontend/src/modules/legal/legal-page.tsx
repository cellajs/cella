// review:reviewed by:flipvanhaaren (2026-12-16, 354f5d95)

import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { objectEntries } from 'shared/utils/object-keys';
import { spyAnchorId } from '~/hooks/scroll-spy';
import { RegisterSpySections } from '~/hooks/use-scroll-spy';
import { SimpleHeader } from '~/modules/common/simple-header';
import { LegalAside } from '~/modules/legal/legal-aside';
import { legalConfig } from '~/modules/legal/legal-config';
import { legalTextComponents } from '~/modules/legal/legal-text-components';
import { legalOverviewId } from '~/modules/legal/legal-types';
import { MarketingLayout } from '~/modules/marketing/layout';

const subjects = objectEntries(legalConfig).map(([subject, { label, sections }]) => ({ id: subject, label, sections }));

export function LegalPage() {
  const { t } = useTranslation();

  // The route parses the subject, so an unknown one is already the default
  const { subject: currentSubject } = useParams({ from: '/_public/legal/$subject' });
  const { label, sections } = legalConfig[currentSubject];
  const Component = legalTextComponents[currentSubject];

  return (
    <MarketingLayout title="c:legal">
      <div className="container my-4 gap-4 md:mt-8 md:flex">
        <div className="mx-auto md:mt-3 md:w-1/4 md:min-w-48">
          <SimpleHeader className="p-3" text="c:legal_text" />
          {/* Only the nav sticks: a sticky intro takes too much of a phone's short viewport */}
          <div className="sticky top-3 z-10 max-h-[calc(100dvh-1.5rem)] overflow-y-auto">
            <LegalAside subjects={subjects} currentSubject={currentSubject} className="py-2" />
          </div>
        </div>

        <div className="flex min-h-svh flex-col md:w-3/4">
          <div
            key={currentSubject}
            id={spyAnchorId(legalOverviewId)}
            className="prose bg-background mb-40 min-h-svh max-w-full px-4 pt-4 md:px-8 lg:mx-auto lg:max-w-4xl"
          >
            <h2 className="pt-8 pb-4 text-2xl font-bold">{t(label)}</h2>
            {/* The route loader resolves the lazy text, so it renders without suspending */}
            <Component />
            <RegisterSpySections ids={sections.map((section) => section.id)} />
          </div>
        </div>
      </div>
    </MarketingLayout>
  );
}
