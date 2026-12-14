// review:flipvanhaaren status:reviewed (2026-12-14, e3f32ebd)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { membersRouteSearchParamsSchema, membersSearchDefaults } from '~/modules/memberships/search-params-schemas';
import { EmbeddedOrganizationComponent } from '~/modules/organization/route-components/embedded';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/embed/$tenantId/$organizationSlug/organization')({
  validateSearch: membersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(membersSearchDefaults)] },
  head: ({ match }) => pageHead(cachedOrganizationName(match.context)),
  component: EmbeddedOrganizationComponent,
});
