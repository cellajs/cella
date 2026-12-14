// review:flipvanhaaren status:reviewed (2026-12-14, 1c7ad167)

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import { attachmentsRouteSearchParamsSchema, attachmentsSearchDefaults } from '~/modules/attachment/search-params-schemas';
import { OrganizationAttachmentsComponent } from '~/modules/organization/route-components/attachments';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { tabHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/attachments')({
  staticData: { navTab: { id: 'attachments', label: 'c:attachment_other', description: 'c:tab_attachments.text' } },
  validateSearch: attachmentsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(attachmentsSearchDefaults)] },
  head: ({ match }) => tabHead(match, cachedOrganizationName(match.context)),
  component: OrganizationAttachmentsComponent,
});
