// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { RocketIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Organization } from 'sdk';
import { isUnpublishedDraft } from 'shared';
import { ConfirmForm } from '~/modules/common/confirm/confirm-form';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { PageHeader } from '~/modules/common/page/header';
import { showsChannelTabsInMenu } from '~/modules/common/page/tab-routes';
import { toaster } from '~/modules/common/toaster/toaster';
import { ArchivedBanner } from '~/modules/entities/archived-banner';
import { ChannelMoreMenu } from '~/modules/entities/channel-more-menu';
import { ChannelPageTabs } from '~/modules/entities/channel-page-tabs';
import { DraftBanner } from '~/modules/entities/draft-banner';
import { useCan } from '~/modules/entities/use-can';
import { HeaderJoinedButton } from '~/modules/memberships/joined-button';
import { organizationQueryOptions, useOrganizationPublishMutation, useOrganizationUpdateMutation } from '~/modules/organization/query';

export function OrganizationPage({ organizationId }: { organizationId: string }) {
  const { data: organization } = useSuspenseQuery(organizationQueryOptions(organizationId));

  const can = useCan();
  const canUpdate = can('update', 'organization', organization);

  const { mutateAsync } = useOrganizationUpdateMutation();

  const header = {
    entity: organization,
    panel: <HeaderJoinedButton channel={organization} />,
    more: <ChannelMoreMenu channel={organization} />,
  };

  return (
    <>
      <PageHeader
        {...header}
        cover={
          canUpdate
            ? {
                save: (bannerUrl) => mutateAsync({ path: { organizationId: organization.id }, body: { bannerUrl } }),
                organizationId: organization.id,
              }
            : undefined
        }
        hasTabRow={!showsChannelTabsInMenu('organization')}
      />
      {organization.archived && <ArchivedBanner channel={organization} />}
      {isUnpublishedDraft(organization) && canUpdate && (
        <DraftBanner channel={organization} publishForm={<PublishOrganizationForm organization={organization} />} />
      )}
      <ChannelPageTabs header={header} />
    </>
  );
}

/** The toast says how many draft invitations the publish sent. */
function PublishOrganizationForm({ organization }: { organization: Pick<Organization, 'id' | 'name'> }) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const { mutate, isPending } = useOrganizationPublishMutation();

  const publish = () =>
    mutate(
      { path: { organizationId: organization.id } },
      {
        onSuccess: ({ invitationCount }) => {
          const description = invitationCount ? t('c:invitations_sent', { count: invitationCount }) : undefined;
          toaster.success(t('c:success.publish_resource', { name: organization.name }), { description });
          overlay?.close();
        },
      },
    );

  return <ConfirmForm icon={RocketIcon} label={t('c:publish')} loading={isPending} onConfirm={publish} />;
}
