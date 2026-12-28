// review:unreviewed

import { unhandled } from '../utils/unhandled.ts';
import type { RowToCheck } from './engine/types.ts';

/**
 * A closed vocabulary the JS check, the compiled SQL and the frontend share.
 * `own` requires the actor to match `createdBy`; `shared` requires a shared row and a visitor who presents its link code.
 */
export type RowConditionName = 'own' | 'shared';

/** `actorId` is absent for a visitor; `linkCode` is the link code a visitor presents. */
export interface ConditionActor {
  actorId?: string;
  linkCode?: string;
}

/** The row fields a condition reads. */
export type RowForCondition = { createdBy?: string | null } & Record<string, unknown>;

/** The row a condition reads: the row's fields and its `createdBy`. */
export const conditionRowOf = (row: RowToCheck): RowForCondition => ({ ...row.fields, createdBy: row.createdBy });

/** Whether a policy cell is a row condition name. */
export const isRowCondition = (value: unknown): value is RowConditionName => value === 'own' || value === 'shared';

/**
 * A timestamp column a share is decided on.
 * @throws Error when the row lacks it: a narrowed select must not read as a deleted row or an ended share.
 */
const requireShareTimestamp = (row: RowForCondition, column: 'deletedAt' | 'shareEndsAt'): string | null => {
  const value = row[column];
  if (value === null || typeof value === 'string') return value;
  throw new Error(`[Permission] A shared row without ${column}: every check of a share selects it.`);
};

/** Whether a shared row is not deleted and its end has not passed; a `null` end is a share without an end. */
const shareIsActive = (row: RowForCondition): boolean => {
  const deletedAt = requireShareTimestamp(row, 'deletedAt');
  const shareEndsAt = requireShareTimestamp(row, 'shareEndsAt');
  return deletedAt === null && (shareEndsAt === null || Date.parse(shareEndsAt) > Date.now());
};

/** The backend's `rowConditionWhere` is the SQL twin of this check; a parity test asserts the two agree. */
export const matchesRowCondition = (name: RowConditionName, row: RowForCondition, actor: ConditionActor): boolean => {
  switch (name) {
    case 'own':
      return !!actor.actorId && !!row.createdBy && row.createdBy === actor.actorId;
    // A signed-in actor never reads through a share; the engine's draft rule keeps a draft from a visitor.
    case 'shared':
      return !actor.actorId && !!actor.linkCode && row.shared === true && row.linkCode === actor.linkCode && shareIsActive(row);
    default:
      return unhandled(name);
  }
};
