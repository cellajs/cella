// review:flipvanhaaren status:reviewed (2026-12-14, 2fa4d29c)

import { createFileRoute } from '@tanstack/react-router';
import { OrganizationToolComponent } from '~/modules/organization/route-components/tool';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { pageHead } from '~/utils/app-title';

/** Any `organization.tabs` id without a static sibling route resolves here; the tool's own API authorizes access. */
export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/$tool')({
  head: ({ match }) => pageHead(cachedOrganizationName(match.context)),
  component: OrganizationToolComponent,
});
