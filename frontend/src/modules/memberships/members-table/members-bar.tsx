// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { TrashIcon, UserRoundPlusIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, hierarchy } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell, tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { useRoleSearchFilter } from '~/modules/common/search/use-role-search-filter';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import { ChannelInvitationsCount } from '~/modules/memberships/channel-invitations-count';
import { DeleteMemberships } from '~/modules/memberships/delete-memberships';
import type { MembersTableProps } from '~/modules/memberships/members-table/members-table';
import { fetchMembersForExport } from '~/modules/memberships/query';
import type { Member, MembersSearch } from '~/modules/memberships/types';
import { openInviteDialog } from '~/modules/user/invite/invite-users';
import type { PageRequest } from '~/query/lists/fetch-all-pages';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

interface MembersTableBarProps extends Required<MembersTableProps>, BaseTableBarProps<Member, MembersSearch> {
  canUpdate: boolean;
}

export function MembersTableBar({
  channel,
  selected,
  searchVars,
  setSearch,
  queryKey,
  columnState,
  ownsPage,
  canUpdate,
  clearSelection,
}: MembersTableBarProps) {
  const { t } = useTranslation();

  const total = useListQueryTotal(queryKey);

  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const inviteContainerRef = useRef<HTMLDivElement>(null);

  const { q, role, orderBy } = searchVars;
  const barFilters = tableBarFilters({ searchVars, setSearch, clearSelection, reset: { q: '', role: undefined } });

  const organizationId = channelOrganizationId(channel);

  const searchFilters = useRoleSearchFilter({
    roles: hierarchy.getRoles(channel.entityType),
    value: role,
    onChange: (role) => {
      clearSelection();
      setSearch({ role });
    },
  });

  const confirmRemove = () =>
    openDeleteDialog({
      id: 'delete-memberships',
      triggerRef: deleteButtonRef,
      resource: 'c:member',
      count: selected.length,
      content: <DeleteMemberships channel={channel} members={selected} onDeleted={clearSelection} />,
      title: t('c:remove_resource', { resource: t('c:member_other') }),
      description: (
        <NamedText
          i18nKey="c:confirm.remove_members"
          name={channel.name}
          values={{ emails: selected.map((member) => member.email ?? member.name) }}
        />
      ),
    });

  const openInvite = (triggerRef: TriggerRef) => {
    if (!onlineManager.isOnline()) return toastOffline();
    openInviteDialog({ channel, triggerRef, containerRef: inviteContainerRef });
  };

  const fetchExport = (page: PageRequest) => {
    const { id: channelId, entityType: channelType, tenantId } = channel;
    return fetchMembersForExport({ q, orderBy, role, channelId, channelType, tenantId, organizationId }, page);
  };

  return (
    <TableBarShell
      {...barFilters}
      {...{ searchVars, total }}
      resource="c:member"
      searchName="memberSearch"
      action={canUpdate ? { icon: UserRoundPlusIcon, label: t('c:invite'), onClick: openInvite } : undefined}
      floatAction={ownsPage}
      countExtra={canUpdate && !barFilters.isFiltered && <ChannelInvitationsCount channel={channel} />}
      searchFilters={searchFilters}
      viewMenu={{
        ...columnState,
        export:
          ownsPage && canUpdate
            ? { filename: `${appConfig.slug}-${channel.slug}-members`, selectedRows: selected, fetchRows: fetchExport }
            : undefined,
      }}
      focusView={ownsPage}
      selection={{
        count: selected.length,
        onClear: clearSelection,
        children: <TableBarButton ref={deleteButtonRef} variant="destructive" onClick={confirmRemove} icon={TrashIcon} label={t('c:remove')} />,
      }}
      after={<div ref={inviteContainerRef} className="empty:hidden" />}
    />
  );
}
