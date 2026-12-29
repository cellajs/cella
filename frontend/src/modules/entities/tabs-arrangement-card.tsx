// review:unreviewed

import { LockIcon } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { mergeSlotArrangements, type SlotToolsConfig, type ToolsConfig } from 'shared/tools-config';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { type ArrangedChannel, arrangePlacements, dataTabOrder, keepUnshownIds, moreTabIds } from '~/lib/placements';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { reorderColumn } from '~/modules/common/data-table/reorder-column';
import { RowDragPreview } from '~/modules/common/data-table/row-drag-preview';
import type { TableColumn } from '~/modules/common/data-table/types';
import { getNavTabCandidates, getTabsRouteId, hostsDataTabs, rendersOutsideRoute } from '~/modules/common/page/tab-routes';
import { ToolCard } from '~/modules/common/tool-card';
import { invalidateChannelsInside } from '~/modules/entities/channel-caches';
import type { EnrichedChannel } from '~/modules/entities/types';
import { LtiTabNameCell, type LtiTabRow, LtiTabSwitch, useLtiTabRows } from '~/modules/lti-platform/lti-tab-rows';
import { Button } from '~/modules/ui/button';
import { HelpText } from '~/modules/ui/help-toggle';
import { Switch } from '~/modules/ui/switch';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

interface TabRow {
  id: string;
  /** Translated: module-scope renderers use it as is. */
  name: string;
  /** Translated; absent when the tab declares none. */
  description?: string;
  order: number;
  locked?: boolean;
  /** Switched on: a declared tab by the row's own hidden ids, an LTI tool's tab by its resource link. */
  visible: boolean;
  /** Hidden by a channel above: the switch stays off and disabled, even when the row's own ids show the tab. */
  hiddenAbove?: boolean;
  /** Sits in the More menu and opens as a sheet, by the narrowest layer that stores a list. */
  inMoreMenu: boolean;
  /** A route tab that renders outside its route, a tool, or an LTI tool's tab. */
  fitsMoreMenu: boolean;
  /** An LTI tool's tab; the channel's hidden ids never name it. */
  lti?: LtiTabRow;
}

type ChannelTabsSlot = `${ChannelEntityType}.tabs`;

/** An LTI tool never placed in the channel; its row lists last and stays out of the stored order. */
const isUnplaced = (row: TabRow) => !!row.lti && !row.lti.tab.resourceLink;

// Content stays on the row's first line: nothing shifts while a description unfolds
const firstLineCellClass = tw('grid grid-rows-(--dg-row-height) content-start justify-center');

const renderRowDragPreview = (row: TabRow) => <RowDragPreview name={row.name} />;

interface TabsArrangementCardProps {
  entity: EnrichedChannel & ArrangedChannel & { toolsConfig: ToolsConfig };
  /** A slot of a channel type below the entity arranges the tabs of every row of that type inside it. */
  slot?: ChannelTabsSlot;
  /** Returns the write's promise; the write reports its own failure. */
  onPersist: (toolsConfig: ToolsConfig) => Promise<unknown>;
}

interface ResolvedCardProps extends Omit<TabsArrangementCardProps, 'slot'> {
  slot: ChannelTabsSlot;
  /** The layout route whose `navTab` child routes are the slot's tabs. */
  routeId: string;
}

/** UI only, never authorization: lists the tabs ungated and stores only the row's own hidden ids. */
export function TabsArrangementCard(props: TabsArrangementCardProps) {
  const slot = props.slot ?? `${props.entity.entityType}.tabs`;
  const routeId = getTabsRouteId(slot) ?? '';
  // Places LTI tabs only in the entity's own slot on a layout with a `$ltiTab` route: a row below places its own
  const placesLtiTabs = appConfig.has.ltiPlatform && slot === `${props.entity.entityType}.tabs` && hostsDataTabs(routeId);
  // Without LTI rows the card cannot tell a stored LTI tab id from a stale one: a write keeps every stored id
  return placesLtiTabs ? (
    <LtiTabsArrangement {...props} slot={slot} routeId={routeId} />
  ) : (
    <TabsArrangement {...props} slot={slot} routeId={routeId} lti={{ rows: [], read: false }} />
  );
}

function LtiTabsArrangement(props: ResolvedCardProps) {
  const { t } = useTranslation();
  const { rows, query } = useLtiTabRows(props.entity);
  return (
    <TabsArrangement {...props} lti={{ rows, read: query.isSuccess }}>
      {query.isError && (
        <p className="text-muted-foreground mt-3 flex items-center gap-2 text-sm">
          {t('c:lti_tabs.failed')}
          <Button variant="ghost" size="sm" loading={query.isFetching} onClick={() => query.refetch()}>
            {t('c:try_again')}
          </Button>
        </p>
      )}
    </TabsArrangement>
  );
}

interface TabsArrangementProps extends ResolvedCardProps {
  /** Until `read`, a write keeps the stored ids the card does not show. */
  lti: { rows: LtiTabRow[]; read: boolean };
  children?: ReactNode;
}

function TabsArrangement({ entity, slot, routeId, onPersist, lti, children }: TabsArrangementProps) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');
  const hiddenAboveIdPrefix = useId();

  const typeBelow = slot === `${entity.entityType}.tabs` ? undefined : hierarchy.channelTypes.find((type) => slot === `${type}.tabs`);
  const slotConfig = entity.toolsConfig[slot];
  const inherited = entity.included?.inheritedToolsConfig?.[slot];
  const hidden = new Set(slotConfig?.hidden ?? []);
  const hiddenAboveIds = new Set(inherited?.hidden ?? []);
  const moreIds = moreTabIds(slot, mergeSlotArrangements(inherited, slotConfig));
  // Every write replaces the slot's config: the stored More list travels along
  const storedMore = slotConfig?.more && { more: slotConfig.more };

  // Draft order applies at drop time: the reorder does not wait on the mutation round-trip.
  const persistedOrderKey = (slotConfig?.order ?? []).join();
  const [draft, setDraft] = useState<{ order: string[]; persistedOrderKey: string } | null>(null);
  const draftOrder = draft?.persistedOrderKey === persistedOrderKey ? draft.order : null;

  const declaredRows: TabRow[] = getNavTabCandidates(routeId).map((tab) => {
    const resource = tab.resource ? t(tab.resource) : '';
    return {
      ...tab,
      name: t(tab.label, { resource }),
      description: tab.description ? t(tab.description, { resource }) : undefined,
      visible: !hidden.has(tab.id),
      hiddenAbove: !tab.locked && hiddenAboveIds.has(tab.id),
      inMoreMenu: moreIds.includes(tab.id),
      fitsMoreMenu: rendersOutsideRoute(routeId, tab.id),
    };
  });
  const ltiTabRows: TabRow[] = lti.rows.map((row) => ({
    id: row.id,
    name: row.name,
    order: dataTabOrder,
    visible: !!row.tab.resourceLink?.enabled,
    inMoreMenu: moreIds.includes(row.id),
    fitsMoreMenu: true,
    lti: row,
  }));
  const arranged = arrangePlacements(
    slot,
    [...declaredRows, ...ltiTabRows],
    mergeSlotArrangements(inherited, draftOrder ? { order: draftOrder } : slotConfig),
  );
  const rows = [...arranged.filter((row) => !isUnplaced(row)), ...arranged.filter(isUnplaced)];
  const movable = rows.filter((row) => !isUnplaced(row)).length;

  // The rows below read the entity's arrangement through their own `included`. The write reports its own failure.
  const persistSlot = (nextConfig: SlotToolsConfig) =>
    onPersist({ [slot]: nextConfig }).then(
      () => {
        if (typeBelow) invalidateChannelsInside(entity.id);
      },
      () => {},
    );

  const hiddenAboveId = (row: TabRow) => `${hiddenAboveIdPrefix}-${row.id}`;

  // A write never stores the id of an unplaced LTI tool
  const orderOf = (ids: string[]) => {
    const stored = ids.filter((id) => !rows.some((row) => row.id === id && isUnplaced(row)));
    return lti.read ? stored : keepUnshownIds(slotConfig?.order ?? [], stored);
  };

  const toggleHidden = (id: string, visible: boolean) => {
    const nextHidden = rows.filter((row) => !row.lti && (row.id === id ? !visible : !row.visible)).map((row) => row.id);
    void persistSlot({ order: orderOf(rows.map((row) => row.id)), hidden: nextHidden, ...storedMore });
  };

  const toggleMoreMenu = (id: string, inMoreMenu: boolean) => {
    const more = inMoreMenu ? [...moreIds, id] : moreIds.filter((moreId) => moreId !== id);
    void persistSlot({ order: orderOf(rows.map((row) => row.id)), hidden: [...hidden], more });
  };

  const reorder = (ids: string[]) => {
    const order = orderOf(ids);
    setDraft({ order, persistedOrderKey });
    void persistSlot({ order, hidden: [...hidden], ...storedMore });
  };

  const onRowReorder = (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => {
    if (fromIdx >= movable) return;
    const ids = rows.map((row) => row.id);
    const [moved] = ids.splice(fromIdx, 1);
    let insertAt = edge === 'bottom' ? toIdx + 1 : toIdx;
    if (fromIdx < insertAt) insertAt -= 1;
    ids.splice(Math.min(insertAt, movable - 1), 0, moved);
    reorder(ids);
  };

  const moveRow = (fromIdx: number, step: -1 | 1) => {
    if (fromIdx + step >= movable) return;
    const ids = rows.map((row) => row.id);
    [ids[fromIdx], ids[fromIdx + step]] = [ids[fromIdx + step], ids[fromIdx]];
    reorder(ids);
  };

  const columns: TableColumn<TabRow>[] = [
    // A single tab has no order to change
    ...(movable > 1
      ? [
          reorderColumn<TabRow>({
            getId: rowKeyById,
            getName: (row) => row.name,
            onMove: moveRow,
            rowCount: movable,
            hasGrip: (row) => !isUnplaced(row),
            cellClass: firstLineCellClass,
          }),
        ]
      : []),
    {
      key: 'label',
      name: t('c:resource_name', { resource: t('c:tab') }),
      minWidth: isMobile ? 132 : 160,
      // Rows take their height from this cell: a description wraps where a fixed row would truncate it
      wrapText: true,
      // The name's own line height: it keeps its centred place while its help unfolds
      cellClass: (row) =>
        cn(
          'flex-col items-stretch justify-center py-2',
          (row.description || row.lti) && 'justify-start pt-[calc((var(--dg-row-height)-var(--text-sm)*var(--leading-tight))/2)] pb-3',
        ),
      renderCell: ({ row, tabIndex }) => {
        if (row.lti) return <LtiTabNameCell channel={entity} row={row.lti} tabIndex={tabIndex} />;
        const name = <span className="text-sm leading-tight font-medium">{row.name}</span>;
        return (
          <>
            {row.description ? (
              <HelpText content={<p className="pt-1">{row.description}</p>} tabIndex={tabIndex}>
                {name}
              </HelpText>
            ) : (
              name
            )}
            {row.hiddenAbove && (
              <span id={hiddenAboveId(row)} className="text-muted-foreground text-xs leading-tight">
                {t('c:hidden_above.text')}
              </span>
            )}
          </>
        );
      },
    },
    {
      key: 'visible',
      name: t('c:visible'),
      width: 64,
      cellClass: firstLineCellClass,
      headerCellClass: 'justify-center',
      renderCell: ({ row, tabIndex }) =>
        row.lti ? (
          <LtiTabSwitch channel={entity} row={row.lti} tabIndex={tabIndex} />
        ) : row.locked ? (
          <LockIcon className="size-3.5 opacity-50" aria-label={t('c:locked')} />
        ) : (
          <Switch
            aria-label={`${row.name}: ${t('c:visible')}`}
            aria-describedby={row.hiddenAbove ? hiddenAboveId(row) : undefined}
            tabIndex={tabIndex}
            checked={row.visible && !row.hiddenAbove}
            disabled={row.hiddenAbove}
            onCheckedChange={(visible) => toggleHidden(row.id, visible)}
          />
        ),
    },
    {
      key: 'more',
      name: t('c:more_menu'),
      width: 96,
      cellClass: firstLineCellClass,
      headerCellClass: 'justify-center',
      renderCell: ({ row, tabIndex }) =>
        row.fitsMoreMenu &&
        !isUnplaced(row) && (
          <Switch
            aria-label={`${row.name}: ${t('c:more_menu')}`}
            tabIndex={tabIndex}
            checked={row.inMoreMenu}
            onCheckedChange={(inMoreMenu) => toggleMoreMenu(row.id, inMoreMenu)}
          />
        ),
    },
  ];

  return (
    <ToolCard
      title={typeBelow ? 'c:resource_tabs' : 'c:tabs'}
      resource={typeBelow && `c:${typeBelow}`}
      description={typeBelow ? t('c:resource_tabs.text', { resource: t(`c:${typeBelow}`) }) : t('c:tabs.text')}
    >
      <DataTable
        {...{ rows, columns, onRowReorder, renderRowDragPreview }}
        rowKeyGetter={rowKeyById}
        rowHeight={56}
        enableVirtualization={false}
        enableStickyHeader={false}
      />
      {children}
    </ToolCard>
  );
}
