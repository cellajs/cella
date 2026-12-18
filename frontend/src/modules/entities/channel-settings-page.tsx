// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { type ReactNode, Suspense } from 'react';
import { appConfig, type ChannelEntityType } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import {
  channelSlotConfig,
  getTools,
  type PlacementAction,
  type PlacementDescriptor,
  resolvePlacementList,
  type SlotContexts,
} from '~/lib/placements';
import { AsideAnchor } from '~/modules/common/aside-anchor';
import { PageAside } from '~/modules/common/page/aside';
import { AsideLayout } from '~/modules/common/page/aside-layout';
import { heldChannelRoles } from '~/modules/entities/channel-roles';
import { useCan } from '~/modules/entities/use-can';
import { myMembershipsQueryOptions } from '~/modules/me/query';

/** Typed by the slot's own context, which stays one type per channel type in an app with several. */
type ChannelSettingsHost<C extends ChannelEntityType> = SlotContexts[`${C}.settings`] & { entityType: C; toolsConfig: ToolsConfig };

interface ChannelSettingsSection<C extends ChannelEntityType> extends PlacementDescriptor {
  order: number;
  render: (entity: SlotContexts[`${C}.settings`]) => ReactNode;
}

/** @public On an archived channel the tools needing `update` hide; those needing `archive` or `delete` stay. */
export function useChannelSettingsSections<C extends ChannelEntityType>(entity: ChannelSettingsHost<C>): ChannelSettingsSection<C>[] {
  const channelType = entity.entityType;
  const slot: `${C}.settings` = `${channelType}.settings`;

  const can = useCan();
  const canIgnoringArchive = useCan({ ignoreArchive: true });
  const allowedActions: PlacementAction[] = [
    ...appConfig.entityActions.filter((action) => can(action, channelType, entity)),
    ...(canIgnoringArchive('update', channelType, entity) ? (['archive'] as const) : []),
    ...appConfig.productEntityTypes.filter((type) => can('create', type, entity)).map((type) => `create:${type}` as const),
  ];

  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const pairs = heldChannelRoles(entity, myMemberships?.results ?? []);

  const tools: ChannelSettingsSection<C>[] = getTools(slot);

  return resolvePlacementList(slot, tools, { allowedActions, pairs, slotConfig: channelSlotConfig(entity, slot) });
}

interface ChannelSettingsPageProps<C extends ChannelEntityType> {
  entity: ChannelSettingsHost<C>;
}

export function ChannelSettingsPage<C extends ChannelEntityType>({ entity }: ChannelSettingsPageProps<C>) {
  const sections = useChannelSettingsSections(entity);

  return (
    <AsideLayout
      className="my-4"
      aside={
        <div className="sticky top-15 z-10 mt-2 max-h-[calc(100dvh-3.75rem)] overflow-y-auto p-1">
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
