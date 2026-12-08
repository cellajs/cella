import type { RowToCheck } from './engine/types.ts';

/**
 * A closed vocabulary the JS check, the compiled SQL and the frontend share.
 * `own` requires the actor to match `createdBy`; `shared` requires the visitor to present the row's share code.
 */
export type RowConditionName = 'own' | 'shared';

/** `actorId` is absent for a visitor; `shareCode` is the share code a visitor presents. */
export type ConditionActor = { actorId?: string; shareCode?: string };

/** The row fields a condition reads. */
export type RowForCondition = { createdBy?: string | null } & Record<string, unknown>;

/** The single-row path and the fan-out both read this row: an actor in the fan-out gets the single-row decision. */
export const conditionRowOf = (row: RowToCheck): RowForCondition => ({ ...row.fields, createdBy: row.createdBy });

/** Whether a policy cell is a row condition name. */
export const isRowCondition = (value: unknown): value is RowConditionName => value === 'own' || value === 'shared';

/** `null` means the share never ends; a missing end reads as ended. */
const shareLive = (endsAt: unknown): boolean => endsAt === null || (typeof endsAt === 'string' && Date.parse(endsAt) > Date.now());

/** The backend's `compileRowConditionSql` is the SQL twin of this check; a parity test asserts the two agree. */
export const matchesRowCondition = (name: RowConditionName, row: RowForCondition, actor: ConditionActor): boolean => {
  switch (name) {
    case 'own':
      return !!actor.actorId && !!row.createdBy && row.createdBy === actor.actorId;
    // A signed-in actor never reads through a share; the engine's draft rule keeps a draft from a visitor.
    case 'shared':
      return !actor.actorId && !!actor.shareCode && row.shareCode === actor.shareCode && row.deletedAt === null && shareLive(row.shareEndsAt);
  }
};
