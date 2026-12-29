// review:unreviewed

import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { RocketIcon } from 'lucide-react';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { Organization } from 'sdk';
import { appConfig, isUnpublishedDraft } from 'shared';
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
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { organizationQueryOptions, useOrganizationPublishMutation, useOrganizationUpdateMutation } from '~/modules/organization/query';
import { lazyNamed } from '~/utils/lazy-named';

const JoinedButton = lazyNamed(() => import('~/modules/memberships/joined-button'), 'JoinedButton');

const parentRouteId = '/_app/@{$organizationSlug}/organization';

export function OrganizationPage({ organizationId }: { organizationId: string }) {
  const { t } = useTranslation();

  const { data: organization } = useSuspenseQuery(organizationQueryOptions(organizationId));
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const membership = findMembership(myMemberships?.results ?? [], organization.id);

  const can = useCan();
  const canUpdate = can('update', 'organization', organization);

  const { mutate } = useOrganizationUpdateMutation();

  const updateCover = (bannerUrl: string) =>
    mutate({ path: { organizationId: organization.id }, body: { bannerUrl } }, { onSuccess: () => toaster.success(t('c:success.upload_cover')) });

  const deleteCover = () =>
    mutate(
      { path: { organizationId: organization.id }, body: { bannerUrl: null } },
      { onSuccess: () => toaster.success(t('c:success.delete_resource', { resource: t('c:cover') })) },
    );

  const header = {
    entity: organization,
    panel: membership && appConfig.navigation.joinedState === 'button' && (
      <Suspense>
        <JoinedButton channel={organization} role={membership.role} iconOnlyOnPhone />
      </Suspense>
    ),
    more: <ChannelMoreMenu channel={organization} parentRouteId={parentRouteId} />,
  };

  return (
    <>
      <PageHeader
        {...header}
        cover={canUpdate ? { onUpdate: updateCover, onDelete: deleteCover, organizationId: organization.id } : undefined}
        hasTabRow={!showsChannelTabsInMenu('organization')}
      />
      {organization.archived && <ArchivedBanner channel={organization} />}
      {isUnpublishedDraft(organization) && canUpdate && (
        <DraftBanner channel={organization} publishForm={<PublishOrganizationForm organization={organization} />} />
      )}
      <ChannelPageTabs header={header} parentRouteId={parentRouteId} />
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
