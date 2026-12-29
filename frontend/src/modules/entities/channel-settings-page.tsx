// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { type ReactNode, Suspense, use } from 'react';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import {
  channelSlotConfig,
  getTools,
  type PlacementAction,
  type PlacementDescriptor,
  type PlacementListOptions,
  resolvePlacementList,
  type SlotContexts,
} from '~/lib/placements';
import { AsideAnchor } from '~/modules/common/aside-anchor';
import { PageAside } from '~/modules/common/page/aside';
import { AsideLayout } from '~/modules/common/page/aside-layout';
import { heldChannelRoles } from '~/modules/entities/channel-roles';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useCan } from '~/modules/entities/use-can';
import { myMembershipsQueryOptions } from '~/modules/me/query';

/** Typed by the slot's own context, which stays one type per channel type in an app with several. */
type ChannelSettingsHost<C extends ChannelEntityType> = SlotContexts[`${C}.settings`] & { entityType: C; toolsConfig: ToolsConfig };

interface ChannelSettingsSection<C extends ChannelEntityType> extends PlacementDescriptor {
  order: number;
  render: (entity: SlotContexts[`${C}.settings`]) => ReactNode;
}

/** Gates a channel's settings and More menu placements on what the viewer may do there and the channel roles they hold. */
export function useChannelPlacementOptions(entity: EnrichedChannel): Pick<PlacementListOptions, 'allowedActions' | 'pairs'> {
  const channelType = entity.entityType;
  const can = useCan();
  const canIgnoringArchive = useCan({ ignoreArchive: true });
  const allowedActions: PlacementAction[] = [
    ...appConfig.entityActions.filter((action) => can(action, channelType, entity)),
    ...(canIgnoringArchive('update', channelType, entity) ? (['archive'] as const) : []),
    ...hierarchy.productTypes.filter((type) => can('create', type, entity)).map((type) => `create:${type}` as const),
  ];

  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  return { allowedActions, pairs: heldChannelRoles(entity, myMemberships?.results ?? []) };
}

/** @public On an archived channel the tools needing `update` hide; those needing `archive` or `delete` stay. */
export function useChannelSettingsSections<C extends ChannelEntityType>(entity: ChannelSettingsHost<C>): ChannelSettingsSection<C>[] {
  const slot: `${C}.settings` = `${entity.entityType}.settings`;
  const options = useChannelPlacementOptions(entity);
  const tools: ChannelSettingsSection<C>[] = getTools(slot);

  return resolvePlacementList(slot, tools, { ...options, slotConfig: channelSlotConfig(entity, slot) });
}

/** The cards' code, loaded before the page shows. No card arrives above another. */
const codeBySlot = new Map<string, Promise<unknown>>();

interface ChannelSettingsPageProps<C extends ChannelEntityType> {
  entity: ChannelSettingsHost<C>;
}

export function ChannelSettingsPage<C extends ChannelEntityType>({ entity }: ChannelSettingsPageProps<C>) {
  const sections = useChannelSettingsSections(entity);
  use(loadCardCode(`${entity.entityType}.settings`));

  return (
    <AsideLayout
      // The bar above is the tab bar, or in a sheet its header. Aside and sections stop below it where they start.
      className="my-4 [--bar-height:var(--sticky-stack-nav,calc(3.5rem+1px))] [&_[id^=spy-]]:scroll-mt-[calc(var(--bar-height)-3rem)]"
      aside={
        <div className="sticky top-[calc(var(--bar-height)+1.5rem)] z-10 mt-2 max-h-[calc(100dvh-var(--bar-height)-1.5rem)] overflow-y-auto p-1">
          <PageAside tabs={sections} className="pb-2" />
        </div>
      }
    >
      <div className="flex flex-col gap-8">
        {sections.map((section) => (
          <AsideAnchor key={section.id} id={section.id}>
            <Suspense fallback={null}>{section.render(entity)}</Suspense>
          </AsideAnchor>
        ))}
      </div>
    </AsideLayout>
  );
}

/** Returns one promise per slot, since `use` needs the same one on every render. */
function loadCardCode(slot: `${ChannelEntityType}.settings`): Promise<unknown> {
  const loading = codeBySlot.get(slot) ?? Promise.all(getTools(slot).map((tool) => tool.preload?.()));
  codeBySlot.set(slot, loading);
  return loading;
}
