import type { RetentionConfig } from './config-builder/types.ts';

/** A key of `appConfig.retention`: a period in days. */
export type RetentionKey = keyof RetentionConfig;

/**
 * What a period counts from. `end` is a revocation or else the expiry, `lastMail` the last mail or else the creation,
 * `removal` the removal of the row a record belongs to, `cap` a per-user cap beyond which the least recent rows go,
 * `replacement` the moment a newer version or a delete replaces a stored copy, `completion` the moment work the row
 * tracks finished, such as an export ready to download, and `lastChange` its last write or else its creation.
 */
export type RetentionAnchor =
  | 'creation'
  | 'delete'
  | 'end'
  | 'expiry'
  | 'use'
  | 'lastSignIn'
  | 'lastSeen'
  | 'lastMail'
  | 'refusal'
  | 'windowEnd'
  | 'removal'
  | 'cap'
  | 'replacement'
  | 'completion'
  | 'lastChange';

export interface RetentionPeriod {
  /** Null for a rule bound to its anchor alone: a row's own expiry, a cap, the removal of what it belongs to. */
  period: RetentionKey | null;
  /** The period's value; 0 when `period` is null. */
  days: number;
  anchor: RetentionAnchor;
}

/** A period a job applies: it ends at the job's next run. */
export interface RetentionRule extends RetentionPeriod {
  /** A key of `RetentionSchedule.jobs`. */
  job: string;
}

/** The rows of one table that age out under one rule. */
export interface RetentionRecord extends RetentionRule {
  table: string;
  what: string;
  /** A partition drops whole: a row outlives its period by up to this many days. */
  granularityDays?: number;
  /** For anchor `cap`: the `appConfig` key and its count per user. */
  cap?: { key: string; count: number };
}

/**
 * The lifecycle of an entity type of the hierarchy. An `account` and a `channel` go at their delete, a channel with
 * everything in it. A `tenant` is held after its delete, restorable by a system admin. A `product` is held as a hidden
 * tombstone that tells absent clients of the delete, restorable by no one.
 */
export interface RetentionEntity {
  entityType: string;
  kind: 'account' | 'tenant' | 'channel' | 'product';
  /** From the delete to the removal of the row. */
  hold?: RetentionRule;
  /** An owned embedding: a row no live host names becomes a tombstone this long after its creation. */
  unreferenced?: RetentionRule;
  /** Its stored files and collaborative document go after the row, at the next run of `job`. */
  storage?: { files: boolean; document: boolean; job: string };
}

/** A copy outside the live data, which the deploy's infra expires. */
export interface RetentionCopy extends RetentionPeriod {
  what: string;
}

/** The OpenAPI document's `x-retention`: how long each kind of data lives, derived from the code that removes it. */
export interface RetentionSchedule {
  /** By job name: the longest wait between two runs, in hours. */
  jobs: Record<string, { everyHours: number }>;
  entities: RetentionEntity[];
  records: RetentionRecord[];
  /** The app's steps, which the `retention` job runs before anything ages out. */
  steps: { what: string }[];
  copies: RetentionCopy[];
}
