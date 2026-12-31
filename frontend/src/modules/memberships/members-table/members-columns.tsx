// review:unreviewed

import { ShieldCheckIcon, ShieldMinusIcon, TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { appConfig, hierarchy, isSwitchOn } from 'shared';
import { getProductModule, isMemberCountHidden } from '~/lib/entity-modules';
import { enumSelectEditorOptions, RenderEnumSelect } from '~/modules/common/data-grid/cell-renderers/render-enum-select';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { countColumn, dateColumn, ellipsisColumn, emailColumn } from '~/modules/common/data-table/columns';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { NamedText } from '~/modules/common/named-text';
import type { EnrichedChannel } from '~/modules/entities/types';
import { DeleteMemberships } from '~/modules/memberships/delete-memberships';
import type { Member } from '~/modules/memberships/types';
import { UserCell } from '~/modules/user/user-cell';

interface MembersColumnsOptions {
  channel: EnrichedChannel;
  canUpdate: boolean;
  canRemove: boolean;
  ownsPage: boolean;
}

export function useMembersColumns({ channel, canUpdate, canRemove, ownsPage }: MembersColumnsOptions) {
  const { t } = useTranslation();
  const { entityType } = channel;

  const [primaryStatType] = appConfig.memberCountProductTypes;
  const statTypes = appConfig.memberCountProductTypes.filter((type) => isSwitchOn({ product: type }));

  const columns: TableColumn<Member>[] = [
    ...(canRemove ? [checkboxColumn<Member>()] : []),
    {
      key: 'name',
      name: t('c:name'),
      minWidth: 200,
      sortable: true,
      resizable: true,
      renderCell: ({ row, tabIndex }) => <UserCell user={row} email={row.email} tabIndex={tabIndex} className="font-medium" />,
    },
    // A phone shows no checkboxes: a member is removed from here
    ...(canRemove
      ? [
          ellipsisColumn<Member>(() => [
            {
              label: t('c:remove'),
              icon: TrashIcon,
              variant: 'destructive',
              confirm: (row) => ({
                title: <NamedText i18nKey="c:confirm.remove_members" name={channel.name} values={{ emails: row.name }} />,
                content: <DeleteMemberships channel={channel} members={[row]} />,
              }),
            },
          ]),
        ]
      : []),
    emailColumn({ name: t('c:email'), minBreakpoint: 'md', cellClass: 'text-muted-foreground' }),
    {
      key: 'role',
      name: t('c:role'),
      sortable: true,
      resizable: true,
      placeholderValue: '-',
      renderCell: ({ row }) => t(row.membership.role),
      exportValue: (row) => t(row.membership.role),
      width: 100,
      ...(canUpdate && {
        editable: true,
        editorOptions: enumSelectEditorOptions,
        renderEditCell: (props) => (
          <RenderEnumSelect
            {...props}
            options={hierarchy.getRoles(entityType)}
            currentValue={props.row.membership.role}
            setValue={(row, role) => ({ ...row, membership: { ...row.membership, role } })}
            renderOption={(role) => t(role)}
          />
        ),
      }),
    },
    // The API returns `include=mfa` only for the organization's admins; the column stays empty for anyone else
    ...(canUpdate
      ? [
          {
            key: 'mfaRequired',
            name: t('c:mfa_short'),
            minBreakpoint: 'md',
            width: 70,
            placeholderValue: '-',
            renderCell: ({ row }) => {
              if (row.mfaRequired === undefined) return null;
              const label = t(row.mfaRequired ? 'c:mfa_on' : 'c:mfa_off');
              return (
                <span className="inline-flex" data-tooltip="true" data-tooltip-content={label}>
                  {row.mfaRequired ? <ShieldCheckIcon className="text-success" /> : <ShieldMinusIcon className="text-destructive" />}
                  <span className="sr-only">{label}</span>
                </span>
              );
            },
            exportValue: (row) => (row.mfaRequired === undefined ? undefined : t(row.mfaRequired ? 'c:mfa_on' : 'c:mfa_off')),
          } satisfies TableColumn<Member>,
        ]
      : []),
    dateColumn('createdAt', { name: t('c:created_at'), hidden: !ownsPage }),
    dateColumn('lastSeenAt', { name: t('c:last_seen_at') }),
    // From `include=counts`: the member's last post in this channel, authored counts and sub-channel memberships
    ...(statTypes.includes(primaryStatType)
      ? [
          dateColumn<Member>('lastPostedAt', {
            name: t('c:last_post'),
            get: (row) => {
              const lastPostedAt = row.counts?.activity[primaryStatType];
              return lastPostedAt ? new Date(lastPostedAt) : null;
            },
          }),
        ]
      : []),
    // The response counts only these product types
    ...statTypes.map((type) =>
      countColumn<Member>(`${type}Count`, {
        name: t(`c:${type}`, { count: 2 }),
        icon: getProductModule(type)?.memberStatIcon,
        hidden: isMemberCountHidden(type),
        get: (row) => row.counts?.products[type],
      }),
    ),
    ...hierarchy
      .getOrderedDescendants(entityType)
      .filter((type) => hierarchy.isChannel(type) && type !== 'organization')
      .map((type) =>
        countColumn<Member>(`${type}Count`, {
          name: t(`c:${type}`, { count: 2, defaultValue: type }),
          hidden: isMemberCountHidden(type),
          get: (row) => row.counts?.memberships[type] as number | undefined,
        }),
      ),
  ];

  return useColumnVisibility(columns);
}
