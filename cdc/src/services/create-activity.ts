import { getTableName } from 'drizzle-orm';
import type { ActivityAction, EntityHierarchy, ResourceType } from 'shared';
import { actionToVerb, entityIdColumnKey, hierarchy, recordFromKeys } from 'shared';
import type { ActivityCategory } from '#/modules/activities/activities-db';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '../lib/pino';
import type { CdcActivity } from '../pipeline/parse-message';
import type { TableMeta } from '../types';
import { channelIdColumnKeys } from '../utils/channel-columns';
import { extractStxData } from '../utils/extract-stx-data';
import { getStringValue } from '../utils/get-string-value';

/** Every channel id column of an activity, null: what the row or the event names overrides them. */
export const nullChannelIds = recordFromKeys(channelIdColumnKeys, () => null);

/**
 * Who made a change, as its row's writer column tells: null when the row names none. The context of the write, applied
 * at its commit, names the actor ahead of this.
 * @param row - The new row, or the old one for a hard delete.
 */
function actorOf(row: Record<string, unknown>, action: ActivityAction): string | null {
  // A tombstone names who deleted the row, which is no one when the retention run did.
  if (getStringValue(row, 'deletedAt')) return getStringValue(row, 'deletedBy');
  if (action === 'create') return getStringValue(row, 'createdBy');
  // A null `updatedBy` is a server-driven write.
  if (action === 'update') return getStringValue(row, 'updatedBy');
  // A hard delete leaves the old row, which names its last writer and not who removed it.
  return null;
}

/** The resources whose rows grant access. */
const accessResources = new Set<string>(['membership', 'invitation', 'system_role'] satisfies ResourceType[]);

/** A product row change is `content`; every other change an audit record. */
function categoryOf(tableMeta: TableMeta, h: EntityHierarchy): ActivityCategory {
  if (tableMeta.kind === 'entity') return h.isProduct(tableMeta.type) ? 'content' : 'admin';
  return accessResources.has(tableMeta.type) ? 'access' : 'admin';
}

/**
 * The activity of a change, from its row: who made it, what it is about, and the channels it belongs to. Warns for an
 * empty ancestor column the hierarchy does not declare nullable: every change of a tracked row passes here.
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

  // A resource row has no place in the hierarchy: it carries the channel ids its own columns hold, so a membership's
  // activity names its organization.
  const channelIds: Record<string, string | null> = {};
  if (tableMeta.kind === 'resource') {
    for (const idKey of channelIdColumnKeys) {
      const value = getStringValue(row, idKey);
      if (value) channelIds[idKey] = value;
    }
  }
  // Channel entity ids come from the hierarchy ancestors; declared-nullable ancestors may be null.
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
    // Null defaults, overridden below by channelIds for entities with hierarchy ancestors.
    ...nullChannelIds,
    createdAt: getIsoDate(),
    ...channelIds,
    changedFields,
    stx: extractStxData(row),
    category: categoryOf(tableMeta, h),
    outcome: 'success',
    // The context message of the write, applied at its commit, replaces these.
    source: 'none',
    proofType: null,
    proofId: null,
    requestId: null,
    traceId: null,
    context: null,
    changes: null,
    details: null,
  };
}
