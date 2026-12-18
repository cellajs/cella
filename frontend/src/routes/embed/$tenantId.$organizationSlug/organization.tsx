// review:reviewed by:flipvanhaaren (2026-12-14, e3f32ebd)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { membersRouteSearchParamsSchema, membersSearchDefaults } from '~/modules/memberships/search-params-schemas';
import { EmbeddedOrganizationComponent } from '~/modules/organization/route-components/embedded';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/embed/$tenantId/$organizationSlug/organization')({
  validateSearch: membersRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(membersSearchDefaults)] },
  head: ({ match }) => pageHead(cachedChannelName('organization', match.context.organizationId)),
  component: EmbeddedOrganizationComponent,
});
