// review status:unreviewed

import { recordFromKeys } from 'shared';
import { unboundColumns } from 'shared/testing/unbound-columns';
import { mockActivity } from '../../../backend/src/modules/activities/activities-mocks';
import type { ProductRow } from '../lib/api-messages';
import type { CdcActivity, DmlMessage, ParseMessageResult } from '../pipeline/parse-message';
import type { PendingChange, TableMeta } from '../types';
import { channelIdColumnKeys } from '../utils/channel-columns';

/** A DML message as pgoutput delivers it; the cast stands in for relation metadata that nothing under test reads. */
export function dmlMessage(
  tag: 'insert' | 'update' | 'delete',
  table: string,
  row: Record<string, unknown>,
  oldRow?: Record<string, unknown>,
): DmlMessage {
  if (tag === 'delete') return { tag, relation: { name: table }, old: row } as unknown as DmlMessage;
  return { tag, relation: { name: table }, new: row, old: oldRow ?? null } as unknown as DmlMessage;
}

/** A registry entry with only what the pipeline reads; the cast covers the rest of the table and the column map. */
export const tableMetaOf = (kind: TableMeta['kind'], type: string): TableMeta =>
  ({ kind, type, table: { [Symbol.for('drizzle:Name')]: `${type}s` }, auditedColumns: [] }) as unknown as TableMeta;

const defaultEntity: NonNullable<CdcActivity['entityType']> = 'attachment';
const defaultTable = 'attachments';

/** Built once: the seeded mock never changes, and reseeding faker per call slows a test of many changes. */
let cdcActivityDefaults: CdcActivity | undefined;

/** A CDC activity with test defaults from the backend `mockActivity`, with a key for every channel id column. */
export function mockCdcActivity(overrides: Partial<CdcActivity> = {}): CdcActivity {
  cdcActivityDefaults ??= {
    ...recordFromKeys(channelIdColumnKeys, () => null),
    ...mockActivity('cdc:default', {
      entityType: defaultEntity,
      resourceType: null,
      tenantId: 'tenant-1',
      actorId: 'user-1',
      organizationId: 'org-1',
      changedFields: null,
      stx: null,
    }),
    action: 'create',
    tableName: defaultTable,
    type: `${defaultEntity}.created`,
  };
  return { ...cdcActivityDefaults, ...overrides };
}

/** ParseMessageResult fixture. */
export function mockParseResult(
  overrides: {
    action?: CdcActivity['action'];
    entityType?: CdcActivity['entityType'];
    resourceType?: CdcActivity['resourceType'];
    subjectId?: string;
    organizationId?: string | null;
    tableMeta?: 'entity' | 'resource';
  } = {},
): ParseMessageResult {
  const type = overrides.entityType ?? overrides.resourceType ?? defaultEntity;
  const kind = overrides.tableMeta ?? (overrides.resourceType ? 'resource' : 'entity');

  const activity = mockCdcActivity({
    action: overrides.action ?? 'create',
    entityType: overrides.entityType ?? (kind === 'entity' ? (type as CdcActivity['entityType']) : null),
    resourceType: overrides.resourceType ?? null,
    subjectId: overrides.subjectId ?? `entity-${Math.random().toString(36).slice(2, 8)}`,
    organizationId: overrides.organizationId ?? null,
    tableName: type,
    type: `${type}.${overrides.action === 'delete' ? 'deleted' : 'created'}` as CdcActivity['type'],
  });

  return { activity, rowData: { id: activity.subjectId ?? 'unknown' }, oldRowData: null, tableMeta: tableMetaOf(kind, type) };
}

type Row = Record<string, unknown> & { id?: string };

/** A change as the transaction buffer hands it on, alone in a source transaction that commits at its LSN. */
export const pendingChange = (lsn: string, result: ParseMessageResult): PendingChange => ({
  lsn,
  commitLsn: lsn,
  commitEndLsn: lsn,
  index: 0,
  xid: 1,
  result,
});

/** A parsed change; an entity row gets its host column null, since the replication stream carries every column. */
export function tableChange({
  tableMeta,
  action,
  rowData,
  oldRowData = null,
  organizationId = (rowData.organizationId as string | undefined) ?? null,
  lsn = `0/${rowData.id}`,
}: {
  tableMeta: TableMeta;
  action: CdcActivity['action'];
  rowData: Row;
  oldRowData?: Row | null;
  organizationId?: string | null;
  lsn?: string;
}): PendingChange {
  const entity = tableMeta.kind === 'entity';
  return pendingChange(lsn, {
    activity: mockCdcActivity({
      action,
      organizationId,
      entityType: entity ? (tableMeta.type as CdcActivity['entityType']) : null,
      resourceType: entity ? null : (tableMeta.type as CdcActivity['resourceType']),
    }),
    rowData: (entity ? { ...unboundColumns(tableMeta.type), ...rowData } : rowData) as ParseMessageResult['rowData'],
    oldRowData: (entity && oldRowData ? { ...unboundColumns(tableMeta.type), ...oldRowData } : oldRowData) as ParseMessageResult['oldRowData'],
    tableMeta,
  });
}

/** PendingChange fixture. */
export function mockPendingChange(overrides: {
  lsn: string;
  action?: CdcActivity['action'];
  entityType?: CdcActivity['entityType'];
  resourceType?: CdcActivity['resourceType'];
  subjectId?: string;
  organizationId?: string | null;
  tableMeta?: 'entity' | 'resource';
}): PendingChange {
  return pendingChange(overrides.lsn, mockParseResult(overrides));
}

/** A recorded attachment row as its message is built from it; `extra` adds columns to the row. */
export function mockProductRow(seq: number, extra: Record<string, unknown> = {}, subjectId = `entity-${seq}`): ProductRow {
  const activity = mockCdcActivity({ subjectId });
  return { activity: { ...activity, id: `act-${seq}` }, rowData: { id: subjectId, seq, ...extra }, seq };
}
