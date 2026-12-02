import { retentionSchedule } from 'virtual:retention-schedule';
import { appConfig } from 'shared';
import type { RetentionAnchor, RetentionEntity, RetentionKey, RetentionRecord, RetentionRule } from 'shared/retention-schedule';
import type { TKey } from '~/lib/i18n-locales';

export { retentionSchedule };

const { jobs, copies, entities } = retentionSchedule;

/** What a period counts from, as a label-form noun the privacy and docs pages put after "days after". */
export const retentionAnchorLabels: Record<RetentionAnchor, TKey> = {
  creation: 'c:retention_anchor.creation',
  delete: 'c:retention_anchor.delete',
  end: 'c:retention_anchor.end',
  expiry: 'c:retention_anchor.expiry',
  use: 'c:retention_anchor.use',
  lastSignIn: 'c:retention_anchor.last_sign_in',
  lastSeen: 'c:retention_anchor.last_seen',
  lastMail: 'c:retention_anchor.last_mail',
  refusal: 'c:retention_anchor.refusal',
  windowEnd: 'c:retention_anchor.window_end',
  removal: 'c:retention_anchor.removal',
  cap: 'c:retention_anchor.cap',
  replacement: 'c:retention_anchor.replacement',
  completion: 'c:retention_anchor.completion',
  lastChange: 'c:retention_anchor.last_change',
};

/** Days the longest-kept copy outlives what it copies: database backups and earlier file versions alike. */
export const copyDays = Math.max(0, ...copies.map(({ days }) => days));

/** Hours from a rule's anchor until its row is gone: the period, a partition's width and the wait for the job's next run. */
export const hoursUntilRemoved = ({ days, job, granularityDays = 0 }: RetentionRule & Pick<RetentionRecord, 'granularityDays'>) =>
  (days + granularityDays) * 24 + jobs[job].everyHours;

/** Hours from a delete until the entity's row is gone; zero for an entity without a hold. */
export const entityRemovedHours = ({ hold }: RetentionEntity) => (hold ? hoursUntilRemoved(hold) : 0);

/** Hours from an unreferenced row's creation until it is gone: its tombstone comes first, then the hold. */
export const unreferencedRemovedHours = ({ unreferenced, hold }: RetentionEntity) =>
  unreferenced && hold ? hoursUntilRemoved(unreferenced) + hoursUntilRemoved(hold) : 0;

/** Hours until the last copy is gone, given the hours until removal: the stored files' cleanup run, then the longest copy. */
export const lastCopyHours = (removedHours: number, storage?: RetentionEntity['storage']) =>
  removedHours + (storage ? jobs[storage.job].everyHours : 0) + copyDays * 24;

/** Entities by kind, in hierarchy order. */
export const entitiesOfKind = (kind: RetentionEntity['kind']) => entities.filter((entity) => entity.kind === kind);

/** The records of the schedule in schedule order, the demo period only while demos are on. */
export const retentionRecords = retentionSchedule.records.filter((record) => record.period !== 'demoTenantDays' || appConfig.has.demos);

/** The first record under a period of `appConfig.retention`; undefined once no code applies that period. */
export const recordOfPeriod = (period: RetentionKey) => retentionRecords.find((record) => record.period === period);

/** Hours a row can outlive its period: the longest wait between two runs of a job. */
export const cleanupWaitHours = Math.max(0, ...Object.values(jobs).map(({ everyHours }) => everyHours));
