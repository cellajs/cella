// review:unreviewed

import { Link } from '@tanstack/react-router';
import type { TFunction } from 'i18next';
import { PencilIcon, ShieldIcon, TrashIcon, UserRoundIcon } from 'lucide-react';
import { appConfig, type ChannelEntityType, hierarchy, isSwitchOn } from 'shared';
import { getProductModule } from '~/lib/entity-modules';
import { DeleteQuestion } from '~/modules/common/confirm/popconfirm';
import { CellLabel, countColumn, dateColumn, ellipsisColumn } from '~/modules/common/data-table/columns';
import type { EllipsisOption } from '~/modules/common/data-table/table-ellipsis';
import type { TableColumn } from '~/modules/common/data-table/types';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { getChannelRoute, pageTopHashNav } from '~/modules/entities/channel-route';
import { DeleteChannels, type DeleteChannelsProps } from '~/modules/entities/delete-channels';
import type { ChannelIncluded, EnrichedChannel } from '~/modules/entities/types';
import type { CanCheck } from '~/modules/entities/use-can';
import { Button } from '~/modules/ui/button';

/** @public */
export const channelNameColumn = <TRow extends EnrichedChannel>(t: TFunction): TableColumn<TRow> => ({
  key: 'name',
  name: t('c:name'),
  sortable: true,
  minWidth: 200,
  resizable: true,
  renderCell: ({ row, tabIndex }) => (
    <Button variant="cell" size="cell" render={<Link {...getChannelRoute(row)} {...pageTopHashNav} draggable={false} tabIndex={tabIndex} />}>
      <EntityAvatar entity={row} className="size-8" />
      <CellLabel className="font-medium">
        <HighlightText text={row.name} />
      </CellLabel>
    </Button>
  ),
});

interface ChannelActionsOptions<TRow extends EnrichedChannel> extends Pick<DeleteChannelsProps<TRow>, 'send'> {
  can: CanCheck;
  onEdit: (channel: TRow, triggerRef: TriggerRef) => void;
}

/** @public Edit and Delete, each only on a row the viewer may change that way. */
export const channelActionsColumn = <TRow extends EnrichedChannel>(
  t: TFunction,
  { can, onEdit, send }: ChannelActionsOptions<TRow>,
): TableColumn<TRow> =>
  ellipsisColumn((row) => {
    const edit: EllipsisOption<TRow> = { label: t('c:edit'), icon: PencilIcon, onSelect: onEdit };
    const remove: EllipsisOption<TRow> = {
      label: t('c:delete'),
      icon: TrashIcon,
      variant: 'destructive',
      confirm: (channel) => ({
        title: <DeleteQuestion resource={`c:${channel.entityType}`} name={channel.name} />,
        content: <DeleteChannels channels={[channel]} send={send} />,
      }),
    };
    return [...(can('update', row.entityType, row) ? [edit] : []), ...(can('delete', row.entityType, row) ? [remove] : [])];
  });

type CountedChannel = EnrichedChannel & { included?: ChannelIncluded };

/**
 * When the channel last received a row of the first product type that members are counted by, of a list read with `include=counts`.
 * `sortable` where the list route sorts by it.
 * @public
 */
export const channelLastPostColumn = <TRow extends CountedChannel>(
  t: TFunction,
  { sortable = false }: { sortable?: boolean } = {},
): TableColumn<TRow> =>
  dateColumn('lastPostedAt', {
    name: t('c:last_post'),
    sortable,
    get: ({ included }) => {
      const lastPostedAt = included?.counts?.activity?.[appConfig.memberCountProductTypes[0]]?.created;
      return lastPostedAt ? new Date(lastPostedAt) : null;
    },
  });

/** Widened: the descendants' type includes the organization, which has no count. */
const descendantCounts = ({ included }: CountedChannel): Partial<Record<string, number>> | undefined => included?.counts?.entities;

/**
 * Members per role and rows per descendant type, of a list read with `include=counts`.
 * Of the descendants, the deepest channel type and the first product show by default; the View menu offers the rest.
 * @public
 */
export function channelCountColumns<TRow extends CountedChannel>(t: TFunction, channelType: ChannelEntityType): TableColumn<TRow>[] {
  const mostPrivilegedRole = hierarchy.getMostPrivilegedRole(channelType);
  const descendants = hierarchy.getOrderedDescendants(channelType).filter((type) => !hierarchy.isProduct(type) || isSwitchOn({ product: type }));
  const shownByDefault = [descendants.filter(hierarchy.isChannel).at(-1), descendants.find(hierarchy.isProduct)];

  return [
    ...hierarchy.getRoles(channelType).map((role) =>
      countColumn<TRow>(`${role}Count`, {
        name: t(`c:${role}`, { count: 2 }),
        icon: role === mostPrivilegedRole ? ShieldIcon : UserRoundIcon,
        get: (row) => row.included?.counts?.membership?.[role],
      }),
    ),
    ...descendants.map((type) =>
      countColumn<TRow>(`${type}Count`, {
        name: t(`c:${type}`, { count: 2 }),
        icon: hierarchy.isProduct(type) ? getProductModule(type)?.memberStatIcon : undefined,
        hidden: !shownByDefault.includes(type),
        get: (row) => descendantCounts(row)?.[type],
      }),
    ),
  ];
}
