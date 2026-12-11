// review status:unreviewed

import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Outlet } from '@tanstack/react-router';
import { RocketIcon } from 'lucide-react';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { Organization } from 'sdk';
import { appConfig, isUnpublishedDraft } from 'shared';
import { ConfirmForm } from '~/modules/common/confirm-form';
import { FocusViewContainer } from '~/modules/common/focus-view';
import { PageHeader } from '~/modules/common/page/header';
import { PageTabNav } from '~/modules/common/page/tab-nav';
import { ScrollReset } from '~/modules/common/scroll-reset';
import { toaster } from '~/modules/common/toaster/toaster';
import { ArchivedBanner } from '~/modules/entities/archived-banner';
import { DraftBanner } from '~/modules/entities/draft-banner';
import { useCan } from '~/modules/entities/use-can';
import { useChannelTabOptions } from '~/modules/entities/use-channel-tab-options';
import { AddLtiTab } from '~/modules/lti-platform/add-lti-tab';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { organizationQueryOptions, useOrganizationPublishMutation, useOrganizationUpdateMutation } from '~/modules/organization/query';
import { cn } from '~/utils/cn';
import { lazyNamed } from '~/utils/lazy-named';

const JoinedButton = lazyNamed(() => import('~/modules/memberships/joined-button'), 'JoinedButton');

/** The toast says how many held invitations the publish sent. */
function PublishOrganizationForm({ organization, close }: { organization: Pick<Organization, 'id' | 'name' | 'tenantId'>; close: () => void }) {
  const { t } = useTranslation();
  const { mutate, isPending } = useOrganizationPublishMutation();

  const publish = () =>
    mutate(
      { path: { tenantId: organization.tenantId, organizationId: organization.id } },
      {
        onSuccess: ({ invitationCount }) => {
          const description = invitationCount ? t('c:invitations_sent', { count: invitationCount }) : undefined;
          toaster.success(t('c:success.publish_resource', { name: organization.name }), { description });
          close();
        },
      },
    );

  return <ConfirmForm icon={RocketIcon} label={t('c:publish')} pending={isPending} onConfirm={publish} onCancel={close} />;
}

export function OrganizationPage({ organizationId, tenantId }: { organizationId: string; tenantId: string }) {
  const { t } = useTranslation();

  const { data: organization } = useSuspenseQuery(organizationQueryOptions(organizationId, tenantId));
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const membership = findMembership(myMemberships?.results ?? [], organization.id);

  const can = useCan();
  const canUpdate = can('update', 'organization', organization);
  const tabOptions = useChannelTabOptions(organization);

  const { mutate } = useOrganizationUpdateMutation();

  const updateCover = (bannerUrl: string) =>
    mutate(
      { path: { tenantId: organization.tenantId, organizationId: organization.id }, body: { bannerUrl } },
      { onSuccess: () => toaster.success(t('c:success.upload_cover')) },
    );

  const deleteCover = () =>
    mutate(
      { path: { tenantId: organization.tenantId, organizationId: organization.id }, body: { bannerUrl: null } },
      { onSuccess: () => toaster.success(t('c:success.delete_resource', { resource: t('c:cover') })) },
    );

  return (
    <>
      <PageHeader
        entity={organization}
        cover={canUpdate ? { onUpdate: updateCover, onDelete: deleteCover, organizationId: organization.id } : undefined}
        panel={
          membership && (
            <Suspense>
              {/* The `line` page header's column has its own edge; the cover's bar needs room around the button */}
              <div className={cn('flex items-center', appConfig.theme.pageHeader !== 'line' && 'p-2')}>
                <JoinedButton channel={organization} role={membership.role} iconOnlyOnPhone />
              </div>
            </Suspense>
          )
        }
      />
      {organization.archived && <ArchivedBanner channel={organization} />}
      {isUnpublishedDraft(organization) && canUpdate && (
        <DraftBanner channel={organization} publishForm={(close) => <PublishOrganizationForm organization={organization} close={close} />} />
      )}
      <ScrollReset>
        <PageTabNav
          title={organization.name}
          avatar={organization}
          parentRouteId="/_app/$tenantId/$organizationSlug/organization"
          end={<AddLtiTab channel={organization} />}
          {...tabOptions}
        />
        <FocusViewContainer>
          <Outlet />
        </FocusViewContainer>
      </ScrollReset>
    </>
  );
}
