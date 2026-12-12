// review:flipvanhaaren status:reviewed (2026-12-12, 16bec296)

import type { ActivityModel } from '#/modules/activities/activities-db';
import type { entityTables, resourceTables } from '#/tables';
import type { ParseMessageResult } from './pipeline/parse-message';

/** Row data from a pgoutput message. */
export type RowData = Record<string, unknown>;

/** A camelCased row; its `seq` is still text, as pg sends `int8`. */
export interface CdcRowData extends RowData {
  id: string;
}

/** A tracked table from the table registry. */
export type TableMeta = (
  | { kind: 'entity'; table: (typeof entityTables)[keyof typeof entityTables]; type: keyof typeof entityTables }
  | { kind: 'resource'; table: (typeof resourceTables)[keyof typeof resourceTables]; type: keyof typeof resourceTables }
) & {
  /** camelCase key per database column name. */
  columnNameMap: Map<string, string>;
  /** Long-text and unserved keys, stripped from row images. */
  strippedKeys: ReadonlySet<string>;
  /** Keys whose old and new values go into an activity's `changes`. */
  auditedColumns: readonly string[];
};

/** Counts per channel key: a flush's deltas or a counter row's totals. */
export type CounterDeltas = Map<string, Record<string, number>>;

/** A change awaiting its flush. */
export interface PendingChange {
  lsn: string;
  commitLsn: string;
  /** End of the commit record: the position a flush acknowledges. */
  commitEndLsn: string;
  /** Position in its transaction, dropped changes included. */
  index: number;
  xid: number;
  /** On a channel delete: the counts of its suppressed cascade. */
  cascadeCounts?: CounterDeltas;
  /** The row's `seq` after its flush; absent for a hard delete or a row since deleted. */
  seq?: number;
  result: ParseMessageResult;
}

/** A security event's activity before its flush assigns the id. */
export type SecurityActivity = Omit<ActivityModel, 'id'>;

/** A security event awaiting its flush. */
export interface PendingSecurityEvent {
  /** End of its message record; the activity id derives from it. */
  lsn: string;
  /** Equals `lsn`. */
  commitEndLsn: string;
  activity: SecurityActivity;
}

/** What a flush records, in stream order. */
export type PendingEntry = PendingChange | PendingSecurityEvent;
