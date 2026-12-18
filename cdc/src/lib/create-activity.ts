// review:unreviewed

import { getTableName } from 'drizzle-orm';
import type { ActivityAction, EntityHierarchy, ResourceType } from 'shared';
import { actionToVerb, entityIdColumnKey, hierarchy, recordFromKeys } from 'shared';
import { stxSchema } from 'shared/sync/stx';
import type { ActivityKind } from '#/modules/activities/activities-db';
import { getIsoDate } from '#/utils/iso-date';
import type { CdcActivity } from '../pipeline/parse-message';
import type { TableMeta } from '../types';
import { channelIdColumnKeys } from '../utils/channel-columns';
import { log } from './pino';
import { getStringValue } from './row-image';

/** Every channel id column of an activity set to null; the ids a row or an event names override them. */
export const nullChannelIdColumns = recordFromKeys(channelIdColumnKeys, () => null);

/**
 * The writer the row's columns name, or null; the write's provenance, applied at its commit, overrides it.
 * @param row - The new row, or the old one for a hard delete.
 */
function actorOf(row: Record<string, unknown>, action: ActivityAction): string | null {
  // A tombstone names who deleted the row: null when the retention run deleted it.
  if (getStringValue(row, 'deletedAt')) return getStringValue(row, 'deletedBy');
  if (action === 'create') return getStringValue(row, 'createdBy');
  // A null `updatedBy` is a server-driven write.
  if (action === 'update') return getStringValue(row, 'updatedBy');
  // A hard delete leaves the old row, which names its last writer and not who removed it.
  return null;
}

const accessResources = new Set<string>(['membership', 'invitation', 'system_role'] satisfies ResourceType[]);

function activityKindOf(tableMeta: TableMeta, h: EntityHierarchy): ActivityKind {
  if (tableMeta.kind === 'entity') return h.isProduct(tableMeta.type) ? 'content' : 'admin';
  return accessResources.has(tableMeta.type) ? 'access' : 'admin';
}

/**
 * The activity of a change, from its row.
 * @param changedFields - The fields an update changed; null for a create or a delete.
 */
export function createActivity(
  tableMeta: TableMeta,
  row: Record<string, unknown>,
  action: ActivityAction,
  changedFields: string[] | null = null,
  h: EntityHierarchy = hierarchy,
): CdcActivity {
  const entityType = tableMeta.kind === 'entity' ? tableMeta.type : null;
  const resourceType = tableMeta.kind === 'resource' ? tableMeta.type : null;
  const subjectType = tableMeta.type;

  // A resource row has no place in the hierarchy: its activity takes the channel ids its own columns hold.
  const channelIds: Record<string, string | null> = {};
  if (tableMeta.kind === 'resource') {
    for (const idKey of channelIdColumnKeys) {
      const value = getStringValue(row, idKey);
      if (value) channelIds[idKey] = value;
    }
  }
  if (tableMeta.kind === 'entity') {
    const nullableAncestors = h.getNullableAncestors(subjectType);
    for (const ancestor of h.getOrderedAncestors(subjectType)) {
      const colKey = entityIdColumnKey(ancestor);
      const value = getStringValue(row, colKey);
      if (!value && !nullableAncestors.includes(ancestor)) {
        log.warn(`Missing ancestor "${colKey}" for ${subjectType}`, { id: getStringValue(row, 'id') });
      }
      channelIds[colKey] = value ?? null;
    }
  }

  const rawSubjectId = getStringValue(row, 'id');
  if (!rawSubjectId) throw new Error(`createActivity: row missing "id" for ${subjectType} ${action}`);

  // The tenant row has no tenantId column: its own id is the tenantId.
  const tenantId = getStringValue(row, 'tenantId') ?? (resourceType === 'tenant' ? rawSubjectId : null);
  // The organization row has no organizationId column: its own id is the organizationId.
  if (entityType === 'organization') channelIds.organizationId = rawSubjectId;

  return {
    tenantId,
    actorId: actorOf(row, action),
    entityType,
    resourceType,
    action,
    tableName: getTableName(tableMeta.table),
    type: `${subjectType}.${actionToVerb(action)}`,
    subjectId: rawSubjectId,
    // Spread before `channelIds`, which overrides these nulls.
    ...nullChannelIdColumns,
    createdAt: getIsoDate(),
    ...channelIds,
    changedFields,
    // A channel row has no `stx` column, and a malformed value reads as none.
    stx: stxSchema.safeParse(row.stx).data ?? null,
    kind: activityKindOf(tableMeta, h),
    outcome: 'success',
    // The provenance message of the write, applied at its commit, replaces these.
    source: 'none',
    proofType: null,
    proofId: null,
    requestId: null,
    traceId: null,
    sourceDetails: null,
    changes: null,
    details: null,
  };
}
