// review:unreviewed

import type { RetentionConfig } from './config-builder/types.ts';

/** A key of `appConfig.retention`: a period in days. */
export type RetentionKey = keyof RetentionConfig;

/** A wait that ends at the next run of `job` after `days`. */
export interface RetentionWait {
  days: number;
  /** A key of `RetentionSchedule.jobs`. */
  job: string;
}

/** A wait whose `days` are the value of `period`. */
export interface RetentionRule extends RetentionWait {
  period: RetentionKey;
}

/** The rows of one table that age out under one rule. */
export interface RetentionDataKind extends RetentionWait {
  table: string;
  what: string;
  /** SQL of the moment `days` count from; absent when the rows go by their state alone. */
  since?: string;
  /** Absent when the rows go at `since` itself, with 0 `days`. */
  period?: RetentionKey;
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
  /** Quiet this long, a tenant is deleted and a channel whose type has types below it archived; `archived` or `hold` follows. */
  quiet?: RetentionRule;
  /** From a channel's archive to its removal with all it holds. */
  archived?: RetentionRule;
  /** Owned embedding: a row no existing host references becomes a tombstone this long after creation. */
  unreferenced?: RetentionRule;
  /** Its stored files and collaborative document go after the row, at the next run of `job`. */
  storage?: { files: boolean; document: boolean; job: string };
}

/** A copy outside the database, which the deploy's infra expires. */
export interface RetentionCopy {
  what: string;
  period: RetentionKey;
  days: number;
}

/** The OpenAPI document's `x-retention`: how long each kind of data lives, derived from the code that removes it. */
export interface RetentionSchedule {
  /** By job name: the longest wait between two runs, in hours. */
  jobs: Record<string, { everyHours: number }>;
  entities: RetentionEntity[];
  dataKinds: RetentionDataKind[];
  copies: RetentionCopy[];
}
