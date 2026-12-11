// review status:unreviewed

import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/_public/accessibility')({
  beforeLoad: () => {
    throw redirect({ to: '/legal/$subject', params: { subject: 'accessibility' } });
  },
});
