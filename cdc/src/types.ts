import type { ActivityModel } from '#/modules/activities/activities-db';
import type { entityTables, resourceTables } from '#/tables';
import type { ParseMessageResult } from './pipeline/parse-message';

/** Row data from a pgoutput message. */
export type RowData = Record<string, unknown>;

/** A row after camelCase conversion, where a `seq` is still text: pg leaves `int8` a string. */
export interface CdcRowData extends RowData {
  id: string;
}

/** A tracked table from the table registry; a resource table has no place of its own in the hierarchy. */
export type TableMeta = (
  | { kind: 'entity'; table: (typeof entityTables)[keyof typeof entityTables]; type: keyof typeof entityTables }
  | { kind: 'resource'; table: (typeof resourceTables)[keyof typeof resourceTables]; type: keyof typeof resourceTables }
) & {
  /** camelCase key per database column name. */
  columnNameMap: Map<string, string>;
  /** camelCase keys the parser drops from row images: long-text and unserved columns (`unservedColumnsOf`). */
  strippedKeys: ReadonlySet<string>;
  /** camelCase keys whose old and new value an activity records in `changes`. */
  auditedColumns: readonly string[];
};

/** Counter values per channel key: the deltas a flush adds, or the counts a counter row holds. */
export type CounterDeltas = Map<string, Record<string, number>>;

/** A change the worker keeps, on its way from its source transaction to a flush. */
export interface PendingEvent {
  /** Position of the change itself. */
  lsn: string;
  /** Commit position of the change's source transaction, from its BEGIN. */
  commitLsn: string;
  /** End of the source transaction's commit record; a flush acknowledges the `commitEndLsn` of its last change. */
  commitEndLsn: string;
  /** Index of the change in its transaction, counted over every change received, kept or not. */
  index: number;
  /** Id of the change's source transaction, from its BEGIN: it tells whether a recount already saw the change. */
  xid: number;
  /** On a channel delete: per channel key, the counts its cascaded rows take off; their own deletes are not kept. */
  cascadeCounts?: CounterDeltas;
  /** On the delete of a channel below the organization: the users whose memberships of that channel cascaded. */
  formerMemberIds?: string[];
  /** The row's `seq` after its flush, read back on redelivery; absent for a hard delete or a row deleted meanwhile. */
  seq?: number;
  result: ParseMessageResult;
}

/** A security event's activity before its flush gives it an id. */
export type SecurityActivity = Omit<ActivityModel, 'id'>;

/** A security event on its way to a flush: a message of its own, no change of a row. */
export interface PendingSecurityEvent {
  /** End of the event's message record; the activity id derives from this position. */
  lsn: string;
  /** Equals `lsn`: a flush that ends on the event acknowledges this position. */
  commitEndLsn: string;
  activity: SecurityActivity;
}

/** What a flush records: changes of source transactions and security events, in stream order. */
export type PendingItem = PendingEvent | PendingSecurityEvent;
