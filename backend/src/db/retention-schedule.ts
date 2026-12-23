// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import type { RetentionAnchor, RetentionDataKind, RetentionEntity, RetentionKey, RetentionRule, RetentionSchedule } from 'shared/retention-schedule';
import { quietChannelTypes } from '#/db/retention-batches';
import { copyRules, expiryRules, expiryTableOf, lifecyclePeriods, sweepRules, unreferencedRules } from '#/db/retention-rules';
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
 * Builds the app's retention schedule for OpenAPI `x-retention`; call after all modules register.
 * @throws When a referenced job is undeclared or its cron is neither hourly nor daily.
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
  const rule = ({ period, anchor }: { period: RetentionKey | null; anchor: RetentionAnchor }, name: string): RetentionRule => ({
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
        hold: rule(lifecyclePeriods.deletedTenant, 'tenants-removal'),
        quiet: rule(lifecyclePeriods.quietOrganization, 'retention'),
        ...storage,
      };
    }
    if (hierarchy.isChannel(entityType)) {
      return {
        entityType,
        kind: 'channel',
        ...(quietChannelTypes.includes(entityType) && { quiet: rule(lifecyclePeriods.quietChannel, 'retention') }),
        archived: rule(lifecyclePeriods.archivedChannel, 'retention'),
        ...storage,
      };
    }
    return {
      entityType,
      kind: 'product',
      hold: rule(lifecyclePeriods.tombstone, 'retention'),
      ...(ownedTables.has(table) && { unreferenced: rule(lifecyclePeriods.unreferenced, 'retention') }),
      ...storage,
    };
  });

  const dataKinds: RetentionDataKind[] = [
    ...expiryRules.map((expiry) => ({ table: expiryTableOf(expiry), what: expiry.what, ...rule(expiry, 'retention') })),
    ...sweepRules.map((sweep) => ({
      table: sweep.table,
      what: sweep.what,
      ...rule(sweep, 'retention'),
      ...(sweep.cap && { cap: { key: sweep.cap, count: appConfig[sweep.cap] } }),
    })),
    { table: getTableName(tenantsTable), what: 'Demo tenants, with everything in them', ...rule(lifecyclePeriods.demoTenant, 'tenants-removal') },
    {
      table: getTableName(usersTable),
      what: 'Accounts with no membership, no invitation and no system role',
      ...rule(lifecyclePeriods.inactiveAccount, 'retention'),
    },
  ];

  const steps = appRetentionSteps.map(({ what }) => ({ what }));
  const copies = copyRules.map(({ what, period, anchor }) => ({ what, period, days: retention[period], anchor }));

  return { jobs, entities, dataKinds, steps, copies };
}
