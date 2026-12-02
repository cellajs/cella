import type { ActivityCategory } from '#/modules/activities/activities-db';

/**
 * The security event types, as keys: a module declares each one it records in `securityEvents`, and the recorder
 * refuses any other. An app adds its own with `declare module '#/modules/activities/security-event-types'`. A type
 * names the act and its result goes in the activity's `outcome`: one filter by type shows attempts and results.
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
  'bundle.deleted': true;
}

export type SecurityEventType = keyof SecurityEventTypes;

/** A security event a module records: its type, the category it is kept and filtered under, and the keys of its details. */
export interface SecurityEventDeclaration {
  type: SecurityEventType;
  category: Exclude<ActivityCategory, 'content'>;
  /** Keys `details` may carry, each a string, number, boolean or null; `recordSecurityEvent` drops any other. */
  details?: readonly string[];
}
