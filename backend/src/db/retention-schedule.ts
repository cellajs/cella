// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import type { RetentionAnchor, RetentionDataKind, RetentionEntity, RetentionKey, RetentionRule, RetentionSchedule } from 'shared/retention-schedule';
import {
  channelPeriods,
  copyRules,
  expiryRules,
  expiryTableOf,
  inactiveAccountPeriod,
  quietOrganizationPeriod,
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
import { usersTable } from '#/modules/user/user-db';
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

/**
 * The app's retention schedule for the spec's `x-retention`; call it after every module is registered.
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
    const hasFiles = storageColumnsOf(table).length > 0;
    const hasDocument = hierarchy.isProduct(entityType) && getYjsMaterializer(entityType) !== undefined;
    const storage = hasFiles || hasDocument ? { storage: { files: hasFiles, document: hasDocument, job: job('deleted-storage-cleanup') } } : {};
    if (hierarchy.getKind(entityType) === 'user') return { entityType, kind: 'account', ...storage };
    if (entityType === 'organization') {
      return {
        entityType,
        kind: 'tenant',
        hold: rule(tenantPeriods.deleted.period, tenantPeriods.deleted.anchor, 'tenants-removal'),
        quiet: rule(quietOrganizationPeriod.period, quietOrganizationPeriod.anchor, 'retention'),
        ...storage,
      };
    }
    if (hierarchy.isChannel(entityType)) {
      return {
        entityType,
        kind: 'channel',
        quiet: rule(channelPeriods.quiet.period, channelPeriods.quiet.anchor, 'retention'),
        archived: rule(channelPeriods.archived.period, channelPeriods.archived.anchor, 'retention'),
        ...storage,
      };
    }
    return {
      entityType,
      kind: 'product',
      hold: rule(tombstonePeriod.period, tombstonePeriod.anchor, 'retention'),
      ...(ownedTables.has(table) && { unreferenced: rule(unreferencedPeriod.period, unreferencedPeriod.anchor, 'retention') }),
      ...storage,
    };
  });

  const dataKinds: RetentionDataKind[] = [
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
    {
      table: getTableName(usersTable),
      what: 'Accounts with no membership and no system role',
      ...rule(inactiveAccountPeriod.period, inactiveAccountPeriod.anchor, 'retention'),
    },
  ];

  const steps = appRetentionSteps.map(({ what }) => ({ what }));
  const copies = copyRules.map(({ what, period, anchor }) => ({ what, period, days: retention[period], anchor }));

  return { jobs, entities, dataKinds, steps, copies };
}
