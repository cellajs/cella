// review:unreviewed

import { useNavigate } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { ToolCard } from '~/modules/common/tool-card';
import { DeleteToolCard, HideForMe } from '~/modules/entities/channel-settings-tools';
import { DeleteChannels } from '~/modules/entities/delete-channels';
import { TabsArrangementCard } from '~/modules/entities/tabs-arrangement-card';
import { useFollowSavedChannel } from '~/modules/entities/use-follow-saved-channel';
import { deleteOrganizations, useOrganizationUpdateMutation } from '~/modules/organization/query';
import type { EnrichedOrganization } from '~/modules/organization/types';
import { UpdateOrganizationDetailsForm, updateOrganizationDetailsFormId } from '~/modules/organization/update-organization-details-form';
import { UpdateOrganizationForm, updateOrganizationFormId } from '~/modules/organization/update-organization-form';

interface OrganizationCardProps {
  organization: EnrichedOrganization;
}

export function OrganizationGeneralCard({ organization }: OrganizationCardProps) {
  const onSaved = useFollowSavedChannel(organization);
  return (
    <ToolCard title="c:general" formId={updateOrganizationFormId(organization.id)}>
      <UpdateOrganizationForm organization={organization} onSaved={onSaved} />
    </ToolCard>
  );
}

export function OrganizationDetailsCard({ organization }: OrganizationCardProps) {
  const onSaved = useFollowSavedChannel(organization);
  return (
    <ToolCard title="c:details" formId={updateOrganizationDetailsFormId(organization.id)}>
      <UpdateOrganizationDetailsForm organization={organization} onSaved={onSaved} />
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
      channel={organization}
      notice="c:delete_organization_notice.text"
      values={{ days: appConfig.retention.deletedDays }}
      renderDialog={() => (
        <DeleteChannels
          channels={[organization]}
          send={deleteOrganizations}
          onDeleted={() => navigate({ to: appConfig.defaultRedirectPath, replace: true })}
        />
      )}
    >
      <HideForMe channel={organization} />
    </DeleteToolCard>
  );
}
