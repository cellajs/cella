// review:reviewed by:flipvanhaaren (2026-12-14, 2fa4d29c)

import { createFileRoute } from '@tanstack/react-router';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { OrganizationToolComponent } from '~/modules/organization/route-components/tool';
import { pageHead } from '~/utils/app-title';

/** Any `organization.tabs` id without a static sibling route resolves here; the tool's own API authorizes access. */
export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/$tool')({
  head: ({ match }) => pageHead(cachedChannelName('organization', match.context.organizationId)),
  component: OrganizationToolComponent,
});
