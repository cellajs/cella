import { useQuery } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ActorRef } from 'sdk';
import type { EntityActionType, EntityType } from 'shared';
import { type ArrangedChannel, channelSlotConfig, type PlacementGrant } from '~/lib/placements';
import type { NavTabOptions } from '~/modules/common/page/tab-nav';
import { heldContextRoles } from '~/modules/entities/context-roles';
import type { EnrichedChannel } from '~/modules/entities/types';
import { type CanRow, canAccess, currentAccess, useCan } from '~/modules/entities/use-can';
import { AddLtiTab } from '~/modules/lti-platform/add-lti-tab';
import { useLtiTabs } from '~/modules/lti-platform/lti-tabs';
import { myMembershipsQueryOptions } from '~/modules/me/query';

/** `can` answers without the archive rule: an archived channel keeps `update` for unarchiving. */
export const channelTabGrants = (
  can: (action: EntityActionType, entityType: EntityType, row: CanRow) => boolean,
  channel: CanRow,
): PlacementGrant[] => [
  ...(can('update', channel.entityType, channel) ? (['update'] as const) : []),
  ...(can('read', 'user', channel) ? (['people'] as const) : []),
];

/** `channelTabGrants` before a route loads; undefined where the memberships cannot be read. */
export async function loadChannelTabGrants(channel: CanRow): Promise<PlacementGrant[] | undefined> {
  const access = await currentAccess();
  return access ? channelTabGrants((action, entityType, row) => canAccess(access, action, entityType, row), channel) : undefined;
}

/** A list row may come without its writer or its stored arrangement. */
type TabsChannel = EnrichedChannel & ArrangedChannel & { createdBy?: ActorRef | null };

export function useChannelTabOptions(channel: TabsChannel): NavTabOptions {
  const can = useCan({ ignoreArchive: true });
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const { tabs } = useLtiTabs(channel);

  return {
    grants: channelTabGrants(can, channel),
    pairs: heldContextRoles(channel, myMemberships?.results ?? []),
    slotConfig: channelSlotConfig(channel, `${channel.entityType}.tabs`),
    dataTabs: tabs,
    addTabControl: createElement(AddLtiTab, { channel }),
  };
}
