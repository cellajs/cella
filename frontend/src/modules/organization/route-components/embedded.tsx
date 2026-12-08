import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Suspense } from 'react';
import { PageSpinner } from '~/modules/common/spinner';
import { useCan } from '~/modules/entities/use-can';
import { MembersTable } from '~/modules/memberships/members-table/members-table';
import { organizationQueryOptions } from '~/modules/organization/query';

const embeddedOrgApi = getRouteApi('/embed/$tenantId/$organizationSlug');

/** The organization's embedded page: the members its first tab shows, to a role that reads them, without the page around them. */
export function EmbeddedOrganizationComponent() {
  const organizationId = embeddedOrgApi.useRouteContext({ select: (context) => context.organizationId });
  const tenantId = embeddedOrgApi.useRouteContext({ select: (context) => context.tenantId });
  const { data: organization } = useSuspenseQuery(organizationQueryOptions(organizationId, tenantId));
  const can = useCan();
  return (
    <div className="container pt-4">
      <h1 className="mb-4 text-lg font-medium">{organization.name}</h1>
      {can('read', 'user', organization) && (
        <Suspense fallback={<PageSpinner />}>
          <MembersTable key={organization.id} channel={organization} />
        </Suspense>
      )}
    </div>
  );
}
