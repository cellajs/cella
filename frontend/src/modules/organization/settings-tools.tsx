import { useNavigate, useRouter } from '@tanstack/react-router';
import type { Organization } from 'sdk';
import { appConfig } from 'shared';
import type { CallbackArgs } from '~/modules/common/data-table/types';
import { ToolCard } from '~/modules/common/tool-card';
import { DeleteToolCard } from '~/modules/entities/channel-settings-tools';
import { DeleteChannels } from '~/modules/entities/delete-channels';
import { TabsArrangementCard } from '~/modules/entities/tabs-arrangement-card';
import { deleteOrganizations, useOrganizationUpdateMutation } from '~/modules/organization/query';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { UpdateOrganizationDetailsForm } from '~/modules/organization/update-organization-details-form';
import { UpdateOrganizationForm } from '~/modules/organization/update-organization-form';

interface OrganizationCardProps {
  organization: EnrichedOrganization;
}

/** After a save, a new slug moves the URL; otherwise the routes reload in place so their `head` reads the saved name. */
function useSlugChangeCallback(organization: EnrichedOrganization) {
  const navigate = useNavigate();
  const router = useRouter();

  return (args: CallbackArgs<Organization>) => {
    if (args.status !== 'success') return;
    if (organization.slug === args.data.slug) return void router.invalidate();
    navigate({
      to: '/$tenantId/$organizationSlug/organization/settings',
      params: { tenantId: organization.tenantId, organizationSlug: args.data.slug },
      hash: '',
      replace: true,
    });
  };
}

export function OrganizationGeneralCard({ organization }: OrganizationCardProps) {
  const callback = useSlugChangeCallback(organization);
  return (
    <ToolCard label="c:general" unsaved id="update-organization">
      <UpdateOrganizationForm organization={organization} callback={callback} />
    </ToolCard>
  );
}

export function OrganizationDetailsCard({ organization }: OrganizationCardProps) {
  const callback = useSlugChangeCallback(organization);
  return (
    <ToolCard label="c:details" unsaved id="update-organization-details">
      <UpdateOrganizationDetailsForm organization={organization} callback={callback} />
    </ToolCard>
  );
}

export function OrganizationTabsCard({ organization }: OrganizationCardProps) {
  const { mutateAsync } = useOrganizationUpdateMutation();
  return (
    <TabsArrangementCard
      entity={organization}
      onPersist={(toolsConfig) => mutateAsync({ path: { tenantId: organization.tenantId, organizationId: organization.id }, body: { toolsConfig } })}
    />
  );
}

export function OrganizationDeleteCard({ organization }: OrganizationCardProps) {
  const navigate = useNavigate();

  return (
    <DeleteToolCard
      name={organization.name}
      resource="c:organization"
      dialogId="delete-organization"
      channel={organization}
      notice="c:delete_organization_notice.text"
      values={{ days: appConfig.retention.deletedTenantDays }}
      renderDialog={() => (
        <DeleteChannels
          channels={[organization]}
          send={deleteOrganizations}
          resource="c:organization"
          callback={({ status }) => {
            if (status === 'success') navigate({ to: appConfig.defaultRedirectPath, replace: true });
          }}
        />
      )}
    />
  );
}
