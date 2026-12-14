// review:flipvanhaaren status:reviewed (2026-12-14, f69c8a39)

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/_public/accessibility')({
  beforeLoad: () => {
    throw redirect({ to: '/legal/$subject', params: { subject: 'accessibility' } });
  },
});
