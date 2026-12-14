// review:reviewed by:flipvanhaaren (2026-12-14, 011592c7)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { z } from 'zod';
import { preloadLazyComponent } from '~/hooks/use-preload-lazy-components';
import { defaultLegalSubject, legalConfig, legalSubjects } from '~/modules/legal/legal-config';
import { LegalPage } from '~/modules/legal/legal-page';
import { legalTextComponents } from '~/modules/legal/legal-text-components';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/legal/$subject')({
  params: {
    parse: (params) => ({ subject: z.enum(legalSubjects).catch(defaultLegalSubject).parse(params.subject) }),
    stringify: (params) => ({ subject: params.subject }),
  },
  // The text and a language outside the bundle load before the first paint: a lazy text that suspends shows a bare title
  loader: ({ params }) => Promise.all([i18n.loadNamespaces(['c']), preloadLazyComponent(legalTextComponents[params.subject])]),
  head: ({ params }) => pageHead(i18n.t(legalConfig[params.subject].label)),
  component: LegalPage,
});
