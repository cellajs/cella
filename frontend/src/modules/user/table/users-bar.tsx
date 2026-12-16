// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { TrashIcon, UserRoundPlusIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell, tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { useRoleSearchFilter } from '~/modules/common/search/use-role-search-filter';
import { DeleteUsers } from '~/modules/user/delete-users';
import { openInviteDialog } from '~/modules/user/invite/invite-users';
import { pendingSystemInvitesQueryOptions } from '~/modules/user/query';
import type { BaseUser, UsersSearch } from '~/modules/user/types';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type UsersTableBarProps = BaseTableBarProps<BaseUser, UsersSearch>;

export function UsersTableBar({ selected, queryKey, searchVars, setSearch, columnState, clearSelection }: UsersTableBarProps) {
  const { t } = useTranslation();

  const total = useListQueryTotal(queryKey);
  const pending = useQuery(pendingSystemInvitesQueryOptions()).data?.count ?? 0;

  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const inviteContainerRef = useRef<HTMLDivElement>(null);

  const { role, accounts } = searchVars;
  const barFilters = tableBarFilters({ searchVars, setSearch, clearSelection, reset: { q: '', role: undefined, accounts: [] } });

  const roleFilters = useRoleSearchFilter({
    roles: appConfig.systemRoles,
    value: role,
    onChange: (role) => {
      clearSelection();
      setSearch({ role });
    },
  });

  // Anonymous accounts stay out until asked for; one filter option toggles them.
  const includesAnonymous = accounts.includes('anonymous');
  const toggleAnonymous = () => {
    clearSelection();
    setSearch({ accounts: includesAnonymous ? [] : ['anonymous'] });
  };
  const anonymousOption = { value: 'anonymous', label: t('c:anonymous_accounts'), isSelected: includesAnonymous };
  const searchFilters = {
    groups: [...roleFilters.groups, { key: 'accounts', label: t('c:account'), options: [anonymousOption], onToggle: toggleAnonymous }],
    chips: [...roleFilters.chips, ...(includesAnonymous ? [{ key: 'anonymous', label: anonymousOption.label, onRemove: toggleAnonymous }] : [])],
  };

  const openInvite = (triggerRef: TriggerRef) => openInviteDialog({ triggerRef, containerRef: inviteContainerRef });

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-users',
      triggerRef: deleteButtonRef,
      resource: 'c:user',
      count: selected.length,
      content: <DeleteUsers users={selected} onDeleted={clearSelection} />,
      description: (
        <NamedText
          i18nKey="c:confirm.delete_resource"
          values={{
            name: selected.map((user) => user.email ?? user.name),
            resource: t('c:user', { count: selected.length }),
          }}
        />
      ),
    });

  return (
    <TableBarShell
      {...barFilters}
      {...{ searchVars, total }}
      viewMenu={columnState}
      resource="c:user"
      searchName="userSearch"
      action={{ icon: UserRoundPlusIcon, label: t('c:invite'), onClick: openInvite }}
      countExtra={
        !barFilters.isFiltered &&
        pending > 0 && (
          <>
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <span className="text-muted-foreground shrink-0">{t('c:resource_count', { count: pending, resource: t('c:pending') })}</span>
          </>
        )
      }
      searchFilters={searchFilters}
      selection={{
        count: selected.length,
        onClear: clearSelection,
        children: <TableBarButton ref={deleteButtonRef} variant="destructive" onClick={confirmDelete} icon={TrashIcon} label={t('c:delete')} />,
      }}
      after={<div ref={inviteContainerRef} className="empty:hidden" />}
    />
  );
}
