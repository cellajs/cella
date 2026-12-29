// review:unreviewed

import { retentionSchedule } from 'virtual:retention-schedule';
import { appConfig } from 'shared';
import type { RetentionEntity, RetentionWait } from 'shared/retention-schedule';

export { retentionSchedule };

const { jobs, copies } = retentionSchedule;

/** Days the longest-kept copy outlives what it copies: database backups and earlier file versions alike. */
const copyDays = Math.max(0, ...copies.map(({ days }) => days));

/** Hours from the moment a rule counts from until its row is gone. */
export const hoursUntilRemoved = ({ days, job }: RetentionWait) => days * 24 + jobs[job].everyHours;

/** Hours until the last copy is gone: removal, the stored files' cleanup run, then the longest copy. */
export const lastCopyHours = (removedHours: number, storage?: RetentionEntity['storage']) =>
  removedHours + (storage ? jobs[storage.job].everyHours : 0) + copyDays * 24;

export const retentionDataKinds = retentionSchedule.dataKinds.filter((dataKind) => dataKind.period !== 'demoTenantDays' || appConfig.has.demos);
