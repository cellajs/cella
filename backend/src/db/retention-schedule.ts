import { getTableName } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import type { RetentionAnchor, RetentionEntity, RetentionKey, RetentionRecord, RetentionRule, RetentionSchedule } from 'shared/retention-schedule';
import {
  copyRules,
  expiryRules,
  expiryTableOf,
  partitionConfigs,
  sweepRules,
  tenantPeriods,
  tombstonePeriod,
  unreferencedPeriod,
  unreferencedRules,
} from '#/db/retention-rules';
import { appRetentionSteps } from '#/db/retention-steps.app';
import { storageColumnsOf } from '#/db/storage-columns';
import { getBackendJobs } from '#/lib/module';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';
import { entityTables } from '#/tables';

const { retention } = appConfig;

/**
 * The longest wait between two runs of an hourly (`m * * * *`) or a daily (`m h * * *`) cron, in hours.
 * @throws On a cron of any other shape.
 */
const everyHours = (job: string, cron: string): number => {
  const [minute, hour, ...rest] = cron.trim().split(/\s+/);
  const isNumber = (field: string) => /^\d+$/.test(field);
  if (isNumber(minute) && rest.length === 3 && rest.every((field) => field === '*')) {
    if (hour === '*') return 1;
    if (isNumber(hour)) return 24;
  }
  throw new Error(`retention: the cron "${cron}" of job "${job}" is neither hourly nor daily`);
};

const unitDays: Record<string, number> = { day: 1, week: 7, month: 31 };

/** A partition interval in days, a month as 31. @throws On an interval in another unit. */
const intervalDays = (interval: string): number => {
  const match = /^(\d+) (day|week|month)s?$/.exec(interval);
  if (!match) throw new Error(`retention: partition interval "${interval}" is not in days, weeks or months`);
  return Number(match[1]) * unitDays[match[2]];
};

/**
 * The retention schedule of the app's config, for the spec's `x-retention`: the entities walk the hierarchy, the
 * records and copies are the retention rules, and each job's wait comes from its cron. Call it once every module is
 * registered.
 * @throws When no module declares a job a rule names, or its cron is neither hourly nor daily.
 */
export function describeRetention(): RetentionSchedule {
  const crons = new Map(getBackendJobs().map(({ name, cron }) => [name, cron]));
  const jobs: RetentionSchedule['jobs'] = {};
  const job = (name: string): string => {
    const cron = crons.get(name);
    if (!cron) throw new Error(`retention: no module declares the job "${name}"`);
    jobs[name] = { everyHours: everyHours(name, cron) };
    return name;
  };
  const rule = (period: RetentionKey | null, anchor: RetentionAnchor, name: string): RetentionRule => ({
    period,
    days: period ? retention[period] : 0,
    anchor,
    job: job(name),
  });

  const ownedTables = new Set(unreferencedRules.map(({ table }) => table));
  const entities = hierarchy.allTypes.map((entityType): RetentionEntity => {
    const table = getTableName(entityTables[entityType]);
    const files = storageColumnsOf(table).length > 0;
    const document = hierarchy.isProduct(entityType) && getYjsMaterializer(entityType) !== undefined;
    const storage = files || document ? { storage: { files, document, job: job('deleted-storage-cleanup') } } : {};
    if (hierarchy.getKind(entityType) === 'user') return { entityType, kind: 'account', ...storage };
    if (entityType === 'organization') {
      return { entityType, kind: 'tenant', hold: rule(tenantPeriods.deleted.period, tenantPeriods.deleted.anchor, 'tenants-removal'), ...storage };
    }
    if (hierarchy.isChannel(entityType)) return { entityType, kind: 'channel', ...storage };
    return {
      entityType,
      kind: 'product',
      hold: rule(tombstonePeriod.period, tombstonePeriod.anchor, 'retention'),
      ...(ownedTables.has(table) && { unreferenced: rule(unreferencedPeriod.period, unreferencedPeriod.anchor, 'retention') }),
      ...storage,
    };
  });

  const records: RetentionRecord[] = [
    ...partitionConfigs.flatMap(({ name, what, interval, period, anchor }) =>
      period ? [{ table: name, what, ...rule(period, anchor, 'retention'), granularityDays: intervalDays(interval) }] : [],
    ),
    ...expiryRules.map((expiry) => ({ table: expiryTableOf(expiry), what: expiry.what, ...rule(expiry.period, expiry.anchor, 'retention') })),
    ...sweepRules.map(({ table, what, period, anchor, cap }) => ({
      table,
      what,
      ...rule(period, anchor, 'retention'),
      ...(cap && { cap: { key: cap, count: appConfig[cap] } }),
    })),
    {
      table: getTableName(tenantsTable),
      what: 'Demo tenants, with everything in them',
      ...rule(tenantPeriods.demo.period, tenantPeriods.demo.anchor, 'tenants-removal'),
    },
  ];

  const steps = appRetentionSteps.map(({ what }) => ({ what }));
  const copies = copyRules.map(({ what, period, anchor }) => ({ what, period, days: retention[period], anchor }));

  return { jobs, entities, records, steps, copies };
}
