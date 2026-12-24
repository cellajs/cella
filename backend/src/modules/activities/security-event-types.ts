// review:unreviewed

import type { ActivityKind } from '#/modules/activities/activities-db';

/**
 * Security event types, extended by an app through module augmentation; a type identifies the act, never its result.
 * @public
 */
export interface SecurityEventTypes {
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

export type SecurityEventType = keyof SecurityEventTypes;

/** How a module declares a security event it records. */
export interface SecurityEventDeclaration {
  type: SecurityEventType;
  kind: Exclude<ActivityKind, 'content'>;
  /** Keys `details` may carry, each a string, number, boolean or null; `recordSecurityEvent` drops any other. */
  details?: readonly string[];
}
