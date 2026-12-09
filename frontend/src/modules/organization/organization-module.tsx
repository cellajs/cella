import { defineFrontendModule } from '~/lib/module';
import { dangerToolBase, detailsToolBase, generalToolBase, tabsToolBase } from '~/modules/entities/channel-settings-tools';
import { openCreateOrganizationDialog } from '~/modules/organization/create-organization-form';
import { organizationsListQueryOptions, readOrganization } from '~/modules/organization/query';
import { getRouter } from '~/routes/-router-instance';
import { lazyNamed } from '~/utils/lazy-named';

const OrganizationGeneralCard = lazyNamed(() => import('~/modules/organization/settings-tools'), 'OrganizationGeneralCard');
const OrganizationDetailsCard = lazyNamed(() => import('~/modules/organization/settings-tools'), 'OrganizationDetailsCard');
const OrganizationTabsCard = lazyNamed(() => import('~/modules/organization/settings-tools'), 'OrganizationTabsCard');
const OrganizationDeleteCard = lazyNamed(() => import('~/modules/organization/settings-tools'), 'OrganizationDeleteCard');
const OrganizationsGrid = lazyNamed(() => import('~/modules/organization/organizations-grid'), 'OrganizationsGrid');

defineFrontendModule({
  name: 'organizations',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for managing organizations, the highest ancestor in the entity hierarchy.',
  channel: {
    entityType: 'organization',
    menuSection: {
      createAction: (triggerRef) =>
        openCreateOrganizationDialog(triggerRef, (organization) =>
          getRouter().navigate({
            // The bare layout route: `guardNavTabs` opens the first tab `appConfig.arrangements` arranges
            to: '/$tenantId/$organizationSlug/organization',
            params: { tenantId: organization.tenantId, organizationSlug: organization.slug },
          }),
        ),
      label: 'c:organization_other',
    },
    listQuery: (params) => organizationsListQueryOptions(params),
    readOne: (params) => readOrganization(params),
  },
  tools: [
    {
      ...generalToolBase,
      slot: 'organization.settings',
      render: (organization) => <OrganizationGeneralCard organization={organization} />,
    },
    {
      ...detailsToolBase,
      slot: 'organization.settings',
      render: (organization) => <OrganizationDetailsCard organization={organization} />,
    },
    {
      ...tabsToolBase,
      slot: 'organization.settings',
      render: (organization) => <OrganizationTabsCard organization={organization} />,
    },
    {
      ...dangerToolBase('organization', 'c:organization'),
      slot: 'organization.settings',
      render: (organization) => <OrganizationDeleteCard organization={organization} />,
    },
    {
      id: 'organizations',
      label: 'c:organization_other',
      slot: 'user.profile',
      render: ({ user, isSheet }) => (
        <div className="container pt-4">
          <OrganizationsGrid fixedQuery={{ memberUserId: user.id }} saveDataInSearch={!isSheet} focusView={!isSheet} />
        </div>
      ),
    },
  ],
});
