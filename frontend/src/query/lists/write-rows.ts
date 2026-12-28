// review:unreviewed

import { appConfig, type EntityType, hierarchy } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { cacheUpdate, type ListChanges, writeKeepingInvalidated, writeListChanges } from '~/query/lists/cache-mutations';
import { everyHome } from '~/query/lists/create-query-keys';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { isListPage, isPagedList, listRows } from '~/query/lists/list-data';
import type { OrgRow, RowBase } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';

/** True for the `home` list of the channel and the `all` list; a filtered key's server filters cannot be reproduced locally. */
export const matchesCanonicalHome = (queryKey: readonly unknown[], organizationId: string, homeChannelId: string): boolean =>
  queryKey.length === 4 && queryKey[2] === organizationId && (queryKey[3] === homeChannelId || queryKey[3] === everyHome);

/** A row the server soft-deleted: its `deletedAt` holds a date. A channel row has no `deletedAt`. */
export function isTombstone(row: RowBase & { deletedAt?: string | null }): boolean {
  return !!row.deletedAt;
}

/** Compares only the channel id columns both copies carry: a partial row never reads as moved. */
function hasParentChannelChanged(cached: RowBase, incoming: RowBase): boolean {
  const cachedRow = asRecord(cached);
  const incomingRow = asRecord(incoming);
  for (const entityType of appConfig.channelEntityTypes) {
    const key = appConfig.entityIdColumnKeys[entityType];
    if (typeof cachedRow[key] === 'string' && typeof incomingRow[key] === 'string' && cachedRow[key] !== incomingRow[key]) return true;
  }
  return false;
}

/** Splices distinct rows into the organization's lists: new rows enter their `home` list and the `all` list, moved rows leave any other list. Returns the ids of rows a list held that did not move. */
export function spliceRowsIntoLists(
  entityType: EntityType,
  organizationId: string,
  entities: RowBase[],
  rowFor: (entity: RowBase, cachedItem: RowBase | undefined) => RowBase = (entity) => entity,
): Set<string> {
  const seen = new Set<string>();
  if (entities.length === 0) return seen;

  const listPrefix = getEntityQueryKeys(entityType).list.org(organizationId);
  const homed = entities.map((entity) => ({ entity, homeChannelId: hierarchy.resolveHomeId(entityType, entity) }));

  for (const [queryKey, queryData] of queryClient.getQueriesData({ queryKey: listPrefix })) {
    if (!isListPage(queryData) && !isPagedList(queryData)) continue;
    const cachedItems = new Map(listRows<RowBase>(queryData).map((item) => [item.id, item]));
    const changes: ListChanges = { remove: [], update: [], create: [] };

    for (const { entity, homeChannelId } of homed) {
      const cachedItem = cachedItems.get(entity.id);
      const moved = cachedItem !== undefined && hasParentChannelChanged(cachedItem, entity);
      const takesRow = homeChannelId !== null && matchesCanonicalHome(queryKey, organizationId, homeChannelId);
      if (isTombstone(entity) || (moved && !takesRow)) {
        changes.remove.push(entity);
      } else if (cachedItem) {
        // A moved row counts as new to the filtered lists of the channel it moved to
        if (!moved) seen.add(entity.id);
        changes.update.push(rowFor(entity, cachedItem));
      } else if (takesRow) {
        changes.create.push(rowFor(entity, undefined));
      }
    }
    writeListChanges(queryKey, changes);
  }

  return seen;
}

/** Updates existing cached list and detail entries in place without inserting or moving rows across lists. */
export function overwriteRows(rows: OrgRow[]): void {
  for (const row of rows) {
    const keys = getEntityQueryKeys(row.entityType);
    cacheUpdate(keys.list.org(row.organizationId), [row]);
    writeKeepingInvalidated<RowBase>(keys.detail.byId(row.id), (cached) => cached && row);
  }
}

/** Splices rows into lists and replaces matching cached detail entries whole. */
export function writeRows(rows: OrgRow[]): void {
  for (const row of rows) {
    spliceRowsIntoLists(row.entityType, row.organizationId, [row]);
    writeKeepingInvalidated<RowBase>(getEntityQueryKeys(row.entityType).detail.byId(row.id), (cached) => cached && row);
  }
}
