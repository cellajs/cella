import type { QueryKey } from '@tanstack/react-query';
import { appConfig, type EntityType, hierarchy } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { cacheUpdate, type ListChanges, writeKeepingMark, writeListChanges } from '~/query/basic/cache-mutations';
import { isFilterSegment } from '~/query/basic/create-query-keys';
import { getEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { getQueryItems, isInfiniteQueryData, isQueryData } from '~/query/basic/mutate-query';
import type { ItemData, OrgRoutableItemData } from '~/query/basic/types';
import { queryClient } from '~/query/query-client';

/** Excludes filtered keys, whose server filters cannot be reproduced locally. */
export const matchesCanonicalHome = (queryKey: readonly unknown[], organizationId: string, homeChannelId: string): boolean =>
  queryKey.length === 4 && queryKey[2] === organizationId && queryKey[3] === homeChannelId;

/** A row the server soft-deleted: its `deletedAt` holds a date. */
export function isTombstone(row: ItemData): boolean {
  const { deletedAt } = asRecord(row);
  return typeof deletedAt === 'string' && deletedAt.length > 0;
}

/** Only the channel id columns both copies carry count, so a partial row never reads as moved. */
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
  /** At least one filtered list was scanned. Its server-side filter cannot be replicated locally, so callers invalidate those separately. */
  sawFilteredList: boolean;
}

/**
 * Applies rows of one entity type and organization, with distinct ids, across its list caches by canonical-home placement,
 * writing each list once: existing rows update in place, unknown rows enter only an unfiltered home list, and a row that
 * `isRemoved` matches leaves every list. A parent move removes the cached row when `removeOnParentChannelChange` is set;
 * `rowFor` builds each list's row from its cached copy.
 */
export function spliceEntitiesIntoListCaches(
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
 * Writes rows over the copies the organization's lists and a cached detail hold. A row enters no list here: an edit
 * leaves it where the lists hold it, also when it names another parent.
 */
export function overwriteRows(rows: OrgRoutableItemData[]): void {
  for (const row of rows) {
    const keys = getEntityQueryKeys(row.entityType);
    cacheUpdate(keys.list.org(row.organizationId), [row]);
    writeKeepingMark<ItemData>(keys.detail.byId(row.id), (cached) => cached && row);
  }
}

/** Puts into one list the rows it lacks. */
function enterList(listKey: QueryKey, rows: ItemData[]): void {
  const data = queryClient.getQueryData(listKey);
  if (!isQueryData<ItemData>(data) && !isInfiniteQueryData<ItemData>(data)) return;
  const held = new Set(getQueryItems(data).map(({ id }) => id));
  const absent = rows.filter(({ id }) => !held.has(id));
  if (absent.length) writeListChanges(listKey, { remove: [], update: [], create: absent });
}

/**
 * Writes rows a mutation stored or made optimistic: a row any list holds updates in place, and a new row enters its home
 * list and `spanningList`, the organization's list across homes where one exists. The row replaces a cached detail whole:
 * a stored row drops the marks of the optimistic one.
 */
export function writeRows(rows: OrgRoutableItemData[], spanningList?: QueryKey): void {
  for (const row of rows) {
    spliceEntitiesIntoListCaches(row.entityType, row.organizationId, [row]);
    writeKeepingMark<ItemData>(getEntityQueryKeys(row.entityType).detail.byId(row.id), (cached) => cached && row);
  }
  if (spanningList) enterList(spanningList, rows);
}
