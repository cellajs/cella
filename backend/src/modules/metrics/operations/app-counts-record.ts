// review status:unreviewed

import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { context, type Logger, SeverityNumber } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { sql } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { entityCountPrefix, memberCountPrefix } from '#/modules/entities/counter-keys';
import { countChannelRows, countPublicUsers, listCountedOrganizations, sumCountedOrganizationCounters } from '#/modules/metrics/metrics-queries';

/** The most organizations one record lists, a monitor's bound: the others count in the totals alone. */
const maxListedOrganizations = 6000;

/** Milliseconds each statement of the count may run on its connection of the runtime pool. */
const statementMs = 10_000;

/** A process counts at most once in this window, kept in memory: each instance of the API may count in it. */
const countWindowMs = 10 * 60_000;

/** The body's budget: its text escaped as a JSON string, in UTF-8 bytes, and that string gzipped, as the export sends it. */
const maxEscapedBytes = 3 * 1024 * 1024;
const maxGzippedBytes = 900 * 1024;

/** Over budget, organization names are cut to this many characters before any organization leaves the list. */
const cutNameLength = 64;

const gzipText = promisify(gzip);

/** The organization's roles as counter keys, in declared order. */
const roleKeys = hierarchy.getRoles('organization').map((role) => [role, `${memberCountPrefix}${role}`] as const);

const [firstProductType, ...otherProductTypes] = appConfig.productEntityTypes;
/** The types below the organization as counter keys: the first product type, the channel types, the other products. */
const typeKeys = [firstProductType, ...appConfig.channelEntityTypes.filter((type) => type !== 'organization'), ...otherProductTypes].map(
  (type) => [type, `${entityCountPrefix}${type}`] as const,
);

/** A counter row's values of the keys, in their order, zeros included. */
const columnOf = (counts: Record<string, number>, keys: readonly (readonly [string, string])[]) => keys.map(([, key]) => counts[key] ?? 0);

/** One organization: its id, its name, its members by role and its rows by type, each in the order the body names them. */
type OrganizationCounts = [id: string, name: string, memberCounts: number[], entityCounts: number[]];

/** The app's counts in columns, the record's body a monitor reads: role and type names once. No field names a person. */
export interface AppCountsBody {
  /** The public user count, `countPublicUsers`. */
  userCount: number;
  /** All organizations of counted tenants, also those the list leaves out. */
  organizationCount: number;
  roles: string[];
  /** The first product type, the channel types below the organization, the other product types. */
  types: string[];
  /** Members at each role over every counted organization. */
  memberCounts: number[];
  /** Rows of each type over every counted organization. */
  entityCounts: number[];
  /** The organizations with the most members, sorted by id: an unchanged count gives the same text. */
  organizations: OrganizationCounts[];
}

const byId = ([a]: OrganizationCounts, [b]: OrganizationCounts) => (a < b ? -1 : a > b ? 1 : 0);

/** Counts the app at one snapshot: the totals and organizations of tenants of a counted kind, from the channel counters. */
const countApp = () =>
  context.with(suppressTracing(context.active()), () =>
    baseDb.transaction(
      async (tx): Promise<AppCountsBody> => {
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${statementMs}`));
        const ctx = { var: { db: tx } };
        const userCount = await countPublicUsers(ctx);
        const organizationCount = await countChannelRows(ctx, { entityType: 'organization' });
        const sums = await sumCountedOrganizationCounters(
          ctx,
          [...roleKeys, ...typeKeys].map(([, key]) => key),
        );
        const organizations = await listCountedOrganizations(ctx, { limit: maxListedOrganizations });
        return {
          userCount,
          organizationCount,
          roles: roleKeys.map(([role]) => role),
          types: typeKeys.map(([type]) => type),
          memberCounts: roleKeys.map(([, key]) => sums.get(key) ?? 0),
          entityCounts: typeKeys.map(([, key]) => sums.get(key) ?? 0),
          organizations: organizations
            .map(({ id, name, counts }): OrganizationCounts => [id, name, columnOf(counts, roleKeys), columnOf(counts, typeKeys)])
            .sort(byId),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    ),
  );

/** The body's text, and how far it is past its budget: 1 or less when it fits. */
async function measure(body: AppCountsBody) {
  const text = JSON.stringify(body);
  const escaped = JSON.stringify(text);
  const over = Math.max(Buffer.byteLength(escaped) / maxEscapedBytes, (await gzipText(escaped)).length / maxGzippedBytes);
  return { text, over };
}

const cutName = (name: string) => (name.length <= cutNameLength ? name : [...name].slice(0, cutNameLength).join(''));

const sizeOf = ([, , members, entities]: OrganizationCounts) => [...members, ...entities].reduce((sum, count) => sum + count, 0);

/**
 * The body as text within its budget. Over it, names are cut to 64 characters first, then the smallest organizations
 * by members plus rows leave the list until the text fits. The totals still count them.
 */
export async function budgetedText(body: AppCountsBody): Promise<string> {
  let measured = await measure(body);
  if (measured.over <= 1) return measured.text;

  const cut = body.organizations.map(([id, name, members, entities]): OrganizationCounts => [id, cutName(name), members, entities]);
  measured = await measure({ ...body, organizations: cut });
  const largestFirst = cut.toSorted((a, b) => sizeOf(b) - sizeOf(a) || byId(a, b));
  let kept = largestFirst.length;
  while (measured.over > 1 && kept > 0) {
    // The organizations hold nearly all of the text: the list shrinks in proportion, by one at least.
    kept = Math.max(0, Math.min(kept - 1, Math.floor((kept / measured.over) * 0.95)));
    measured = await measure({ ...body, organizations: largestFirst.slice(0, kept).sort(byId) });
  }
  return measured.text;
}

let lastCountAt = Number.NEGATIVE_INFINITY;

/**
 * Takes this process's window for a count.
 * @throws AppError 429 `too_many_requests`, with the seconds to wait as `retryAfter`, within 10 minutes of the last.
 */
export function requireNoRecentCount() {
  const now = Date.now();
  const waitMs = lastCountAt + countWindowMs - now;
  if (waitMs > 0) throw new AppError(429, 'too_many_requests', 'info', { meta: { retryAfter: Math.ceil(waitMs / 1000) } });
  lastCountAt = now;
}

/**
 * Counts the app and emits the counts as one log record of the event `app.counts`, its body the JSON text within its
 * budget. The logger's processor exports the record alone, at once.
 */
export async function sendAppCounts(logger: Logger) {
  const text = await budgetedText(await countApp());
  logger.emit({ eventName: 'app.counts', body: text, severityNumber: SeverityNumber.INFO, severityText: 'info' });
}
