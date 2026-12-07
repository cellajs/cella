import { isUnpublishedDraft } from '../published-rows.ts';
import type { SubjectForPermission } from './engine/types.ts';

/**
 * Closed vocabulary shared by JS, SQL and frontend enforcement. `own` requires the actor to match
 * `createdBy`; `public` requires the row's `public` flag; `shared` requires the visitor to present the row's share code.
 */
export type RowConditionName = 'own' | 'public' | 'shared';

/** The actor for condition evaluation. `actorId` is absent for a visitor; `shareCode` is the share code a visitor presents. */
export type ConditionActor = { actorId?: string; shareCode?: string };

/** The row fields a condition reads. */
export type RowForCondition = { createdBy?: string | null } & Record<string, unknown>;

/**
 * The row a subject's conditions read: `createdBy` comes from the subject, other fields from its `row`. The single-row
 * path and the fan-out both read this row, so actors the fan-out groups by it get the decision the single path makes.
 */
export const conditionRowOf = (subject: SubjectForPermission): RowForCondition => ({ ...subject.row, createdBy: subject.createdBy });

/** Whether a policy cell is a row condition name. */
export const isRowCondition = (value: unknown): value is RowConditionName => value === 'own' || value === 'public' || value === 'shared';

/** Whether a share without an end (null) or with an end still ahead is live; a missing end reads as ended. */
const shareLive = (endsAt: unknown): boolean => endsAt === null || (typeof endsAt === 'string' && Date.parse(endsAt) > Date.now());

/**
 * The check-form the engine and stream dispatch use. Its SQL twin is the backend's
 * `compileRowConditionSql`; a parity test asserts the two agree.
 */
export const matchesRowCondition = (name: RowConditionName, row: RowForCondition, actor: ConditionActor): boolean => {
  switch (name) {
    case 'own':
      return !!actor.actorId && !!row.createdBy && row.createdBy === actor.actorId;
    case 'public':
      return row.public === true;
    // A visitor's alone, on a live, published row whose code they present: a signed-in actor never reads through a share.
    case 'shared':
      return (
        !actor.actorId &&
        !!actor.shareCode &&
        row.shareCode === actor.shareCode &&
        row.deletedAt === null &&
        !isUnpublishedDraft(row) &&
        shareLive(row.shareEndsAt)
      );
  }
};
