// review:unreviewed

import { PencilIcon, TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AccountRecovery } from '~/modules/auth/account/account-recovery';
import { DeleteQuestion } from '~/modules/common/confirm/popconfirm';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { dateColumn, ellipsisColumn, emailColumn } from '~/modules/common/data-table/columns';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { openEditSheet } from '~/modules/common/sheeter/open-edit-sheet';
import { DeleteUsers } from '~/modules/user/delete-users';
import type { BaseUser } from '~/modules/user/types';
import { UpdateUserForm, updateUserFormId } from '~/modules/user/update-user-form';
import { UserCell } from '~/modules/user/user-cell';

export const openUpdateUserSheet = (user: BaseUser, triggerRef: TriggerRef) =>
  openEditSheet({
    id: 'update-user',
    formId: updateUserFormId(user.id),
    resource: 'c:user',
    triggerRef,
    children: (
      <div className="flex flex-col gap-8">
        <UpdateUserForm user={user} />
        <AccountRecovery user={user} />
      </div>
    ),
  });

export const useColumns = () => {
  const { t } = useTranslation();

  const columns: TableColumn<BaseUser>[] = [
    checkboxColumn(),
    {
      key: 'name',
      name: t('c:name'),
      sortable: true,
      minWidth: 200,
      resizable: true,
      renderCell: ({ row, tabIndex }) => <UserCell user={row} email={row.email} tabIndex={tabIndex} className="font-medium" />,
    },
    ellipsisColumn<BaseUser>(() => [
      {
        label: t('c:edit'),
        icon: PencilIcon,
        onSelect: (row, triggerRef) => {
          dropdowner.getState().remove();
          openUpdateUserSheet(row, triggerRef);
        },
      },
      {
        label: t('c:delete'),
        icon: TrashIcon,
        variant: 'destructive',
        confirm: (row) => ({ title: <DeleteQuestion resource="c:user" name={row.name} />, content: <DeleteUsers users={[row]} /> }),
      },
    ]),
    emailColumn({ name: t('c:email'), minBreakpoint: 'md', cellClass: 'text-muted-foreground' }),
    {
      key: 'role',
      name: t('c:role'),
      sortable: true,
      minBreakpoint: 'md',
      resizable: true,
      width: 100,
      renderCell: ({ row }) => (row.role ? t(`c:${row.role}`) : t('c:user')),
    },
    dateColumn('createdAt', { name: t('c:created_at') }),
    dateColumn('lastSeenAt', { name: t('c:last_seen_at') }),
  ];

  return useColumnVisibility(columns);
};
