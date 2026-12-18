// review:unreviewed

import { retentionSchedule } from 'virtual:retention-schedule';
import { appConfig } from 'shared';
import type { RetentionAnchor, RetentionEntity, RetentionRule } from 'shared/retention-schedule';
import type { TKey } from '~/lib/i18n-locales';

export { retentionSchedule };

const { jobs, copies } = retentionSchedule;

/** Label-form nouns for what a period counts from. */
export const retentionAnchorLabels: Record<RetentionAnchor, TKey> = {
  creation: 'c:retention_anchor.creation',
  delete: 'c:retention_anchor.delete',
  end: 'c:retention_anchor.end',
  expiry: 'c:retention_anchor.expiry',
  use: 'c:retention_anchor.use',
  lastSignIn: 'c:retention_anchor.last_sign_in',
  lastSeen: 'c:retention_anchor.last_seen',
  refusal: 'c:retention_anchor.refusal',
  windowEnd: 'c:retention_anchor.window_end',
  removal: 'c:retention_anchor.removal',
  cap: 'c:retention_anchor.cap',
  replacement: 'c:retention_anchor.replacement',
  completion: 'c:retention_anchor.completion',
  lastChange: 'c:retention_anchor.last_change',
  lastActivity: 'c:retention_anchor.last_activity',
  archive: 'c:retention_anchor.archive',
};

/** Days the longest-kept copy outlives what it copies: database backups and earlier file versions alike. */
const copyDays = Math.max(0, ...copies.map(({ days }) => days));

/** Hours from a rule's anchor until its row is gone. */
export const hoursUntilRemoved = ({ days, job }: RetentionRule) => days * 24 + jobs[job].everyHours;

/** Hours until the last copy is gone: removal, the stored files' cleanup run, then the longest copy. */
export const lastCopyHours = (removedHours: number, storage?: RetentionEntity['storage']) =>
  removedHours + (storage ? jobs[storage.job].everyHours : 0) + copyDays * 24;

export const retentionDataKinds = retentionSchedule.dataKinds.filter((dataKind) => dataKind.period !== 'demoTenantDays' || appConfig.has.demos);
