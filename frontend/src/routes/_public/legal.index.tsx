// review:flipvanhaaren status:reviewed (2026-12-14, c74183cc)

import { createFileRoute, redirect } from '@tanstack/react-router';
import { defaultLegalSubject } from '~/modules/legal/legal-config';

export const Route = createFileRoute('/_public/legal/')({
  beforeLoad: () => {
    throw redirect({ to: '/legal/$subject', params: { subject: defaultLegalSubject } });
  },
});
