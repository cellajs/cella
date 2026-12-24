// review:unreviewed

import type { ActivityKind } from '#/modules/activities/activities-db';

/**
 * Act types, extended by an app through module augmentation; a type identifies the act, never its result.
 * @public
 */
export interface ActTypes {
  'auth.sign_in': true;
  'auth.sign_out': true;
  'auth.sessions_revoked': true;
  'auth.mfa_enabled': true;
  'auth.mfa_disabled': true;
  'auth.factor_added': true;
  'auth.factor_removed': true;
  'auth.step_up': true;
  'authz.denied': true;
  'bundle.requested': true;
  'bundle.downloaded': true;
}

export type ActType = keyof ActTypes;

/** How a module declares an act it records. */
export interface ActDeclaration {
  type: ActType;
  kind: Exclude<ActivityKind, 'content'>;
  /** Keys `details` may carry, each a string, number, boolean or null; `recordAct` drops any other. */
  details?: readonly string[];
}
