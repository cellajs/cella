// review:reviewed by:flipvanhaaren (2026-12-14, 1c7ad167)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { attachmentsRouteSearchParamsSchema, attachmentsSearchDefaults } from '~/modules/attachment/search-params-schemas';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { OrganizationAttachmentsComponent } from '~/modules/organization/route-components/attachments';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/attachments')({
  staticData: { navTab: { id: 'attachments', label: 'c:attachment_other', description: 'c:tab_attachments.text' } },
  validateSearch: attachmentsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(attachmentsSearchDefaults)] },
  head: ({ match }) => tabHead(match, cachedChannelName('organization', match.context.organizationId)),
  component: OrganizationAttachmentsComponent,
});
