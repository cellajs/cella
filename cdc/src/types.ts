import type { ActivityModel } from '#/modules/activities/activities-db';
import type { entityTables, resourceTables } from '#/tables';
import type { ParseMessageResult } from './pipeline/parse-message';

/** Row data from a pgoutput message. */
export type RowData = Record<string, unknown>;

/**
 * Entity or resource row data after camelCase conversion, open to entity-specific fields. A `seq` there is the row
 * image's text: pg leaves `int8` a string.
 */
export interface CdcRowData extends RowData {
  id: string;
}

/**
 * What the worker knows of a tracked table, from the table registry. A resource table (a membership, a tenant, an API
 * key) has no place of its own in the hierarchy.
 */
export type TableMeta = (
  | { kind: 'entity'; table: (typeof entityTables)[keyof typeof entityTables]; type: keyof typeof entityTables }
  | { kind: 'resource'; table: (typeof resourceTables)[keyof typeof resourceTables]; type: keyof typeof resourceTables }
) & {
  /** camelCase key per database column name. */
  columnNameMap: Map<string, string>;
  /** camelCase keys the parser drops from row images: long-text columns and those no response carries (`unservedColumnsOf`). */
  strippedKeys: ReadonlySet<string>;
  /** camelCase keys whose old and new value an activity records in `changes`. */
  auditedColumns: readonly string[];
};

/** Counter values per channel key: the deltas a flush adds, or the counts a counter row holds. */
export type CounterDeltas = Map<string, Record<string, number>>;

/** A change the worker keeps, on its way from its source transaction to a flush. */
export interface PendingEvent {
  /** Position of the change itself. A failure is reported at the position of the first change of its flush. */
  lsn: string;
  /** Commit position of the change's source transaction, from its BEGIN. */
  commitLsn: string;
  /** End of the commit record of the change's source transaction, from its COMMIT. A flush acknowledges the one of its last change. */
  commitEndLsn: string;
  /** Index of the change in its transaction, counted over every change received, kept or not. */
  index: number;
  /** Id of the change's source transaction, from its BEGIN: it tells whether a recount already saw the change. */
  xid: number;
  /**
   * On the delete of a channel: what the rows that went with it take off the counts of the channels that remain, per
   * channel key. Their own deletes are no change the worker keeps, so this change carries their counts.
   */
  cascadeCounts?: CounterDeltas;
  /**
   * On the delete of a channel below the organization: the users whose memberships of it went with it. Those deletes
   * are no change the worker keeps either, and the API checks the organization membership each one brought along.
   */
  formerMemberIds?: string[];
  /**
   * The sequence value the change's product row holds once its flush is recorded: the stamp, or the value read back for
   * a change delivered again. A delete gets neither, and neither does a row that left its table since.
   */
  seq?: number;
  result: ParseMessageResult;
}

/** A security event's activity before its flush gives it an id. */
export type SecurityActivity = Omit<ActivityModel, 'id'>;

/** A security event on its way to a flush: a message of its own, no change of a row. */
export interface PendingSecurityEvent {
  /** End of the event's message record: its id derives from it. */
  lsn: string;
  /** The same position: a flush that ends on the event acknowledges it. */
  commitEndLsn: string;
  activity: SecurityActivity;
}

/** What a flush records: changes of source transactions and security events, in stream order. */
export type PendingItem = PendingEvent | PendingSecurityEvent;
