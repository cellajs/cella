// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import type { ActorRef } from 'sdk';
import type { EntityActionType, EntityType } from 'shared';
import { type ArrangedChannel, channelSlotConfig, type PlacementAction } from '~/lib/placements';
import { guardNavTabs, type TabGuardMatch } from '~/modules/common/page/tab-guard';
import { type NavTabOptions, requireChannelTabsRouteId } from '~/modules/common/page/tab-routes';
import { heldChannelRoles } from '~/modules/entities/channel-roles';
import type { EnrichedChannel } from '~/modules/entities/types';
import { type CanRow, canAccess, currentAccess, useCan } from '~/modules/entities/use-can';
import { useLtiTabs } from '~/modules/lti-platform/lti-tabs';
import { myMembershipsQueryOptions } from '~/modules/me/query';

/** `can` decides without the archive rule: an archived channel keeps `update` for unarchiving. */
export const channelTabActions = (
  can: (action: EntityActionType, entityType: EntityType, row: CanRow) => boolean,
  channel: CanRow,
): PlacementAction[] => [
  ...(can('update', channel.entityType, channel) ? (['update'] as const) : []),
  ...(can('read', 'user', channel) ? (['people'] as const) : []),
];

/** A list row may come without its writer or its stored arrangement. */
export interface TabsChannel extends EnrichedChannel, ArrangedChannel {
  createdBy?: ActorRef | null;
}

export function useChannelTabOptions(channel: TabsChannel): NavTabOptions {
  const can = useCan({ ignoreArchive: true });
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const { tabs } = useLtiTabs(channel);

  return {
    allowedActions: channelTabActions(can, channel),
    pairs: heldChannelRoles(channel, myMemberships?.results ?? []),
    slotConfig: channelSlotConfig(channel, `${channel.entityType}.tabs`),
    dataTabs: tabs,
  };
}

/** `beforeLoad` guard of a channel's page tabs, on the slot and actions its tab bar reads. */
export async function guardChannelTabs(matches: readonly TabGuardMatch[], channel: TabsChannel): Promise<void> {
  guardNavTabs(matches, requireChannelTabsRouteId(channel.entityType), {
    slotConfig: channelSlotConfig(channel, `${channel.entityType}.tabs`),
    allowedActions: await loadChannelTabActions(channel),
  });
}

/** `channelTabActions` before a route loads; undefined where the memberships cannot be read. */
async function loadChannelTabActions(channel: CanRow): Promise<PlacementAction[] | undefined> {
  const access = await currentAccess();
  return access ? channelTabActions((action, entityType, row) => canAccess(access, action, entityType, row), channel) : undefined;
}
