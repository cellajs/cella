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

/** Channel id columns initialized to null before row or event ids override them. */
export const nullChannelIdColumns = recordFromKeys(channelIdColumnKeys, () => null);

/**
 * Derives the actor id from row columns; commit-time write provenance overrides it.
 * @param row - New row image, or old row image for a hard delete.
 */
function actorOf(row: Record<string, unknown>, action: ActivityAction): string | null {
  // Tombstone records who deleted the row; null when removed by retention.
  if (getStringValue(row, 'deletedAt')) return getStringValue(row, 'deletedBy');
  if (action === 'create') return getStringValue(row, 'createdBy');
  // Null `updatedBy` indicates a server-driven write.
  if (action === 'update') return getStringValue(row, 'updatedBy');
  // Hard delete carries the old row, whose writer column reflects the last edit, not the remover.
  return null;
}

const accessResources = new Set<string>(['membership', 'invitation', 'system_role'] satisfies ResourceType[]);

function activityKindOf(tableMeta: TableMeta, h: EntityHierarchy): ActivityKind {
  if (tableMeta.kind === 'entity') return h.isProduct(tableMeta.type) ? 'content' : 'admin';
  return accessResources.has(tableMeta.type) ? 'access' : 'admin';
}

/**
 * Builds an activity record from a captured row change.
 * @param changedFields - Modified field keys for updates; null for creates and deletes.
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

  // Resource rows sit outside the entity hierarchy and copy channel ids from their own columns.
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

  // Tenant row has no tenantId column; its own id is the tenantId.
  const tenantId = getStringValue(row, 'tenantId') ?? (resourceType === 'tenant' ? rawSubjectId : null);
  // Organization row has no organizationId column; its own id is the organizationId.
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
    ...nullChannelIdColumns,
    createdAt: getIsoDate(),
    ...channelIds,
    changedFields,
    // Channel rows have no `stx` column; malformed values fall back to null.
    stx: stxSchema.safeParse(row.stx).data ?? null,
    kind: activityKindOf(tableMeta, h),
    outcome: 'success',
    // Overridden at commit when write provenance is present.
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
