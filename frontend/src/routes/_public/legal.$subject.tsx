import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { z } from 'zod';
import { defaultLegalSubject, legalConfig, legalSubjects } from '~/modules/legal/legal-config';
import { LegalPage } from '~/modules/legal/legal-page';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/legal/$subject')({
  params: {
    parse: (params) => ({ subject: z.enum(legalSubjects).catch(defaultLegalSubject).parse(params.subject) }),
    stringify: (params) => ({ subject: params.subject }),
  },
  // A language outside the bundle loads its keys before the text paints
  loader: () => i18n.loadNamespaces(['c']),
  head: ({ params }) => pageHead(i18n.t(legalConfig[params.subject].label)),
  component: LegalPage,
});
