// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import type { UserBase } from 'sdk';
import type { ChannelEntityType } from 'shared';
import { foldText, matchesTerms, parseTerms } from 'shared/utils/text-match';
import type { EnrichedChannel } from '~/modules/entities/types';
import { memberQueryKeys } from '~/modules/memberships/query';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { forEachListQuery, listRows } from '~/query/lists/list-data';

type DeviceRow = EnrichedChannel | UserBase;

const collator = new Intl.Collator();

/** The cached lists that hold one type's rows: a person also sits in the member lists of the channels on this device. */
const listPrefixesOf = (entityType: 'user' | ChannelEntityType): QueryKey[] =>
  entityType === 'user' ? [createEntityKeys('user').list.base, memberQueryKeys.list.base] : [createEntityKeys(entityType).list.base];

const foldedFieldsByRow = new WeakMap<DeviceRow, string[]>();

/** One type's rows in the lists on this device that hold every word of `q`, by name; no words finds them all, and an archived channel is never found. */
export function findOnDevice(entityType: 'user' | ChannelEntityType, q: string): DeviceRow[] {
  const terms = parseTerms(q);
  const rowsById = new Map<string, DeviceRow>();
  for (const prefix of listPrefixesOf(entityType)) {
    forEachListQuery<DeviceRow>(prefix, (_queryKey, data) => {
      for (const row of listRows(data)) {
        const archived = row.entityType !== 'user' && row.archived;
        if (!archived && (!terms.length || matchesTerms(searchFieldsOf(row), terms))) rowsById.set(row.id, row);
      }
    });
  }
  return [...rowsById.values()].sort((a, b) => collator.compare(a.name, b.name));
}

/** The fields the server searches, folded once per row object: a changed row is a new object. */
function searchFieldsOf(row: DeviceRow): string[] {
  const cached = foldedFieldsByRow.get(row);
  if (cached) return cached;
  const fields = (row.entityType === 'user' ? [row.name, row.email ?? ''] : [row.name]).map(foldText);
  foldedFieldsByRow.set(row, fields);
  return fields;
}
