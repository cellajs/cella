// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Suspense } from 'react';
import { FocusViewContainer } from '~/modules/common/focus-view';
import { PageSpinner } from '~/modules/common/spinner';
import { useCan } from '~/modules/entities/use-can';
import { MembersTable } from '~/modules/memberships/members-table/members-table';
import { organizationQueryOptions } from '~/modules/organization/query';

const embeddedOrgApi = getRouteApi('/embed/@{$organizationSlug}');

/** The members table of the organization's first tab, to a role that reads members, without the page around it. */
export function EmbeddedOrganizationComponent() {
  const organizationId = embeddedOrgApi.useRouteContext({ select: (context) => context.organizationId });
  const { data: organization } = useSuspenseQuery(organizationQueryOptions(organizationId));
  const can = useCan();
  return (
    <FocusViewContainer className="gap-0 pt-4">
      <h1 className="mb-4 text-lg font-medium">{organization.name}</h1>
      {can('read', 'user', organization) && (
        <Suspense fallback={<PageSpinner />}>
          <MembersTable key={organization.id} channel={organization} />
        </Suspense>
      )}
    </FocusViewContainer>
  );
}
