// review:reviewed by:flipvanhaaren (2026-12-14, ead6643d)

import { createFileRoute } from '@tanstack/react-router';
import { ChannelErrorComponent } from '~/modules/entities/channel-error-component';
import { organizationLayoutBeforeLoad } from '~/modules/organization/route-logic';

export const Route = createFileRoute('/_app/@{$organizationSlug}')({
  beforeLoad: ({ params, cause }) => organizationLayoutBeforeLoad({ params, cause }),
  errorComponent: ChannelErrorComponent,
});
