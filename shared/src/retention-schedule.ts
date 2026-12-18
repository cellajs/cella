// review:unreviewed

import type { RetentionConfig } from './config-builder/types.ts';

/** A key of `appConfig.retention`: a period in days. */
export type RetentionKey = keyof RetentionConfig;

/**
 * `end` counts from a revocation, else the expiry; `lastChange` from the last write, else the creation.
 * `lastActivity` counts from the last day a person was active or a row changed, `archive` from a channel's archive.
 * `removal` is the removal of the row the aged rows belong to, `cap` a per-user cap past which the least recent rows go,
 * `replacement` a newer version or a delete replacing a stored copy, `completion` the end of the work the row tracks.
 */
export type RetentionAnchor =
  | 'creation'
  | 'delete'
  | 'end'
  | 'expiry'
  | 'use'
  | 'lastSignIn'
  | 'lastSeen'
  | 'refusal'
  | 'windowEnd'
  | 'removal'
  | 'cap'
  | 'replacement'
  | 'completion'
  | 'lastChange'
  | 'lastActivity'
  | 'archive';

export interface RetentionPeriod {
  /** Null for a rule bound to its anchor alone: a row's own expiry, a cap, the removal of what it belongs to. */
  period: RetentionKey | null;
  /** The period's value; 0 when `period` is null. */
  days: number;
  anchor: RetentionAnchor;
}

/** A period a job applies, effective at the job's next run after the period ends. */
export interface RetentionRule extends RetentionPeriod {
  /** A key of `RetentionSchedule.jobs`. */
  job: string;
}

/** The rows of one table that age out under one rule. */
export interface RetentionDataKind extends RetentionRule {
  table: string;
  what: string;
  /** For anchor `cap`: the `appConfig` key and its count per user. */
  cap?: { key: string; count: number };
}

/**
 * The lifecycle of an entity type: an `account` or a `channel` goes at its delete, a channel with all it holds.
 * A deleted `tenant` is held, restorable by a system admin; a deleted `product` stays a tombstone no one restores.
 */
export interface RetentionEntity {
  entityType: string;
  kind: 'account' | 'tenant' | 'channel' | 'product';
  /** From the delete to the removal of the row. */
  hold?: RetentionRule;
  /** Quiet this long, a channel below the organization is archived and a tenant deleted; `archived` or `hold` follows. */
  quiet?: RetentionRule;
  /** From a channel's archive to its removal with all it holds. */
  archived?: RetentionRule;
  /** An owned embedding: a row no existing host names becomes a tombstone this long after its creation. */
  unreferenced?: RetentionRule;
  /** Its stored files and collaborative document go after the row, at the next run of `job`. */
  storage?: { files: boolean; document: boolean; job: string };
}

/** A copy outside the database, which the deploy's infra expires. */
export interface RetentionCopy extends RetentionPeriod {
  what: string;
}

/** The OpenAPI document's `x-retention`: how long each kind of data lives, derived from the code that removes it. */
export interface RetentionSchedule {
  /** By job name: the longest wait between two runs, in hours. */
  jobs: Record<string, { everyHours: number }>;
  entities: RetentionEntity[];
  dataKinds: RetentionDataKind[];
  /** The app's steps, which the `retention` job runs before anything ages out. */
  steps: { what: string }[];
  copies: RetentionCopy[];
}
