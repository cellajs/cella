// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import type { RetentionDataKind, RetentionEntity, RetentionKey, RetentionRule, RetentionSchedule } from 'shared/retention-schedule';
import { quietChannelTypes } from '#/db/retention-batches';
import { copyRules, expiryRules, expiryTableOf, lifecyclePeriods, sweepRules, unreferencedRules } from '#/db/retention-rules';
import { storageColumnsOf } from '#/db/storage-columns';
import { getBackendJobs } from '#/lib/module';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { usersTable } from '#/modules/user/user-db';
import { getYjsMaterializer } from '#/modules/yjs/yjs-materializers';
import { type AgedRows, entityTables } from '#/tables';

const { retention } = appConfig;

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
  const rule = (period: RetentionKey, name: string): RetentionRule => ({ period, days: retention[period], job: job(name) });
  const dataKind = (table: string, what: string, { since, period }: AgedRows): RetentionDataKind => ({
    table,
    what,
    since,
    ...(period ? rule(period, 'retention') : { days: 0, job: job('retention') }),
  });

  const ownedTables = new Set(unreferencedRules.map(({ table }) => table));
  const entities = hierarchy.allTypes.map((entityType): RetentionEntity => {
    const table = getTableName(entityTables[entityType]);
    const hasFiles = storageColumnsOf(table).length > 0;
    const hasDocument = hierarchy.isProduct(entityType) && getYjsMaterializer(entityType) !== undefined;
    const storage = hasFiles || hasDocument ? { storage: { files: hasFiles, document: hasDocument, job: job('deleted-storage-cleanup') } } : {};
    if (entityType === 'user') return { entityType, kind: 'account', ...storage };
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
    ...expiryRules.map((expiry) => dataKind(expiryTableOf(expiry), expiry.what, expiry)),
    ...sweepRules.map((sweep) => dataKind(sweep.table, sweep.what, sweep)),
    {
      table: getTableName(tenantsTable),
      what: 'Demo tenants, with everything in them',
      since: 'created_at',
      ...rule(lifecyclePeriods.demoTenant, 'tenants-removal'),
    },
    {
      table: getTableName(usersTable),
      what: 'Accounts with no membership, no invitation and no system role',
      // The moment `inactiveAccountWhere` compares.
      since: 'greatest(last_seen_at, last_sign_in_at, created_at)',
      ...rule(lifecyclePeriods.inactiveAccount, 'retention'),
    },
    {
      table: getTableName(usersTable),
      what: 'Accounts that open the app only through LTI and administer nothing, with their memberships',
      since: 'greatest(last_seen_at, last_sign_in_at, created_at)',
      ...rule(lifecyclePeriods.inactiveLtiAccount, 'retention'),
    },
  ];

  const copies = copyRules.map(({ what, period }) => ({ what, period, days: retention[period] }));

  return { jobs, entities, dataKinds, copies };
}

/**
 * The longest wait between two runs of an hourly (`m * * * *`) or a daily (`m h * * *`) cron, in hours.
 * @throws On a cron of any other shape.
 */
function everyHours(job: string, cron: string): number {
  const [minute, hour, ...rest] = cron.trim().split(/\s+/);
  const isNumber = (field: string) => /^\d+$/.test(field);
  if (isNumber(minute) && rest.length === 3 && rest.every((field) => field === '*')) {
    if (hour === '*') return 1;
    if (isNumber(hour)) return 24;
  }
  throw new Error(`retention: the cron "${cron}" of job "${job}" is neither hourly nor daily`);
}
