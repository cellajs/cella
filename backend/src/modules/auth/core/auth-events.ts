// review status:unreviewed

import { EventEmitter } from 'node:events';
import type { SessionRevocationReason } from '#/modules/auth/core/sessions/sessions-db';

/** Auth events, off the activity bus since sessions are not CDC-tracked. Handlers catch their own errors. */
export const authEvents = new EventEmitter<{
  /** Sessions that ended, by revocation or with their deleted user; `all` means every session of the user. */
  'session.revoked': [{ userId: string; sessionIds: string[] | 'all'; reason: SessionRevocationReason | 'user_deleted' }];
}>();
