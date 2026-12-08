import type { QueryClient } from '@tanstack/react-query';
import { appConfig, type EntityType, hierarchy } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { type ListChanges, writeKeepingMark, writeListChanges } from '~/query/basic/cache-mutations';
import { isFilterSegment } from '~/query/basic/create-query-keys';
import { getEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { getQueryItems, isInfiniteQueryData, isQueryData } from '~/query/basic/mutate-query';
import type { ItemData, OrgRoutableItemData } from '~/query/basic/types';

/** Excludes filtered keys, whose server filters cannot be reproduced locally. */
export const matchesCanonicalHome = (queryKey: readonly unknown[], organizationId: string, homeChannelId: string): boolean =>
  queryKey.length === 4 && queryKey[2] === organizationId && queryKey[3] === homeChannelId;

/** Compares only the channel id columns both copies carry: a partial row never reads as moved. */
function hasParentChannelChanged(cached: ItemData, incoming: ItemData): boolean {
  const cachedRow = asRecord(cached);
  const incomingRow = asRecord(incoming);
  for (const entityType of appConfig.channelEntityTypes) {
    const key = appConfig.entityIdColumnKeys[entityType];
    if (typeof cachedRow[key] === 'string' && typeof incomingRow[key] === 'string' && cachedRow[key] !== incomingRow[key]) return true;
  }
  return false;
}

interface SpliceResult {
  /** Rows already present in at least one scanned list cache, by id. */
  seen: Set<string>;
  /** Rows newly inserted into their canonical home list, by id. */
  spliced: Set<string>;
  /** True after scanning a filtered list, which the caller invalidates: its server filter cannot run locally. */
  sawFilteredList: boolean;
}

/** Rows must have distinct ids; a row no list holds enters only its unfiltered home list. */
export function spliceEntitiesIntoListCaches(
  queryClient: QueryClient,
  entityType: EntityType,
  organizationId: string,
  entities: ItemData[],
  options: {
    isRemoved?: (entity: ItemData) => boolean;
    removeOnParentChannelChange?: boolean;
    rowFor?: (entity: ItemData, cachedItem: ItemData | undefined) => ItemData;
  } = {},
): SpliceResult {
  const { isRemoved, removeOnParentChannelChange = false, rowFor = (entity) => entity } = options;
  const result: SpliceResult = { seen: new Set(), spliced: new Set(), sawFilteredList: false };
  if (entities.length === 0) return result;

  const listPrefix = getEntityQueryKeys(entityType).list.org(organizationId);
  const homed = entities.map((entity) => ({ entity, homeChannelId: hierarchy.resolveDeepestAncestorId(entityType, entity) }));

  for (const [queryKey, queryData] of queryClient.getQueriesData({ queryKey: listPrefix })) {
    result.sawFilteredList ||= queryKey.slice(2).some(isFilterSegment);

    if (!isQueryData<ItemData>(queryData) && !isInfiniteQueryData<ItemData>(queryData)) continue;
    const cachedItems = new Map(getQueryItems(queryData).map((item) => [item.id, item]));
    const changes: ListChanges = { remove: [], update: [], create: [] };

    for (const { entity, homeChannelId } of homed) {
      const cachedItem = cachedItems.get(entity.id);
      if (isRemoved?.(entity) || (removeOnParentChannelChange && cachedItem && hasParentChannelChanged(cachedItem, entity))) {
        changes.remove.push(entity);
      } else if (cachedItem) {
        result.seen.add(entity.id);
        changes.update.push(rowFor(entity, cachedItem));
      } else if (homeChannelId && matchesCanonicalHome(queryKey, organizationId, homeChannelId)) {
        result.spliced.add(entity.id);
        changes.create.push(rowFor(entity, undefined));
      }
    }
    writeListChanges(queryKey, changes);
  }

  return result;
}

/**
 * Creates enter only the home list, never a filtered or search list.
 * Replaces a cached detail, which an edit made while the create was pending wrote from the optimistic row.
 */
export function insertEntitiesIntoHome(queryClient: QueryClient, entities: OrgRoutableItemData[]): void {
  for (const entity of entities) {
    spliceEntitiesIntoListCaches(queryClient, entity.entityType, entity.organizationId, [entity]);
    writeKeepingMark<ItemData>(queryClient, getEntityQueryKeys(entity.entityType).detail.byId(entity.id), (cached) => cached && entity);
  }
}
