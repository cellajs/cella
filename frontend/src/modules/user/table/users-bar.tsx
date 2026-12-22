// review:unreviewed

import { TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { NamedText } from '~/modules/common/named-text';
import { useRoleSearchFilter } from '~/modules/common/search/use-role-search-filter';
import { DeleteUsers } from '~/modules/user/delete-users';
import type { BaseUser, UsersSearch } from '~/modules/user/types';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type UsersTableBarProps = BaseTableBarProps<BaseUser, UsersSearch>;

export function UsersTableBar({ selection, queryKey, searchVars, filters, setSearch, columnState }: UsersTableBarProps) {
  const { t } = useTranslation();

  const total = useListQueryTotal(queryKey);

  const deleteButtonRef = useRef<HTMLButtonElement>(null);

  const { role, accounts } = searchVars;

  const roleFilters = useRoleSearchFilter({
    roles: appConfig.systemRoles,
    value: role,
    onChange: (role) => setSearch({ role }),
  });

  // Anonymous accounts stay out until asked for; one filter option toggles them.
  const includesAnonymous = accounts.includes('anonymous');
  const toggleAnonymous = () => setSearch({ accounts: includesAnonymous ? [] : ['anonymous'] });
  const anonymousOption = { value: 'anonymous', label: t('c:anonymous_accounts'), isSelected: includesAnonymous };
  const searchFilters = {
    groups: [...roleFilters.groups, { key: 'accounts', label: t('c:account'), options: [anonymousOption], onToggle: toggleAnonymous }],
    chips: [...roleFilters.chips, ...(includesAnonymous ? [{ key: 'anonymous', label: anonymousOption.label, onRemove: toggleAnonymous }] : [])],
  };

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-users',
      triggerRef: deleteButtonRef,
      resource: 'c:user',
      count: selection.rows.length,
      content: <DeleteUsers users={selection.rows} onDeleted={selection.clear} />,
      description: (
        <NamedText
          i18nKey="c:confirm.delete_resource"
          values={{
            name: selection.rows.map((user) => user.email ?? user.name),
            resource: t('c:user', { count: selection.rows.length }),
          }}
        />
      ),
    });

  return (
    <TableBarShell
      {...{ filters, searchVars, total, queryKey }}
      viewMenu={columnState}
      resource="c:user"
      searchName="userSearch"
      searchFilters={searchFilters}
      selection={selection}
      selectionActions={<TableBarButton ref={deleteButtonRef} variant="destructive" onClick={confirmDelete} icon={TrashIcon} label={t('c:delete')} />}
    />
  );
}
