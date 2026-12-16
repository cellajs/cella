// review:reviewed by:flipvanhaaren (2026-12-14, 6cacc053)

import { createFileRoute } from '@tanstack/react-router';
import { PublicLayout } from '~/modules/shell/public-layout';
import { publicLayoutBeforeLoad } from '~/modules/shell/route-logic';

export const Route = createFileRoute('/_public')({
  staticData: { boundary: 'public' },
  beforeLoad: publicLayoutBeforeLoad,
  component: PublicLayout,
});
