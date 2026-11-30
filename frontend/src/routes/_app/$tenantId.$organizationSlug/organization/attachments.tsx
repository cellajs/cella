import { createFileRoute, stripSearchParams } from '@tanstack/react-router';
import i18n from 'i18next';
import { attachmentsRouteSearchParamsSchema, attachmentsSearchDefaults } from '~/modules/attachment/search-params-schemas';
import { OrganizationAttachmentsComponent } from '~/modules/organization/route-components';
import { cachedOrganizationName } from '~/modules/organization/route-logic';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_app/$tenantId/$organizationSlug/organization/attachments')({
  staticData: { navTab: { id: 'attachments', label: 'c:attachment_other', description: 'c:tab_attachments.text' } },
  validateSearch: attachmentsRouteSearchParamsSchema,
  search: { middlewares: [stripSearchParams(attachmentsSearchDefaults)] },
  head: ({ match }) => pageHead(`${i18n.t('c:attachment_other')} · ${cachedOrganizationName(match.context)}`),
  component: OrganizationAttachmentsComponent,
});
