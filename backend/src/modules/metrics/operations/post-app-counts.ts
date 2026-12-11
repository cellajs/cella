import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { z } from '@hono/zod-openapi';
import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { sql } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import { baseDb } from '#/db/db';
import { env } from '#/env';
import { entityCountPrefix, memberCountPrefix } from '#/modules/entities/counter-keys';
import { countChannelRows, countPublicUsers, listCountedOrganizations, sumCountedOrganizationCounters } from '#/modules/metrics/metrics-queries';
import { log } from '#/utils/logger';

/** The most organizations one post lists, the receiver's bound: the others count in the totals alone. */
const maxListedOrganizations = 6000;

/** Milliseconds each statement of the count may run on its connection of the runtime pool. */
const statementMs = 10_000;

/** Timeout of the post, which is never sent again: the next run replaces it. */
const postTimeoutMs = 10_000;

/** The characters of a refusal's `detail` its warning keeps. */
const maxDetailLength = 200;

const gzipBody = promisify(gzip);

/** The organization's roles as counter keys, in declared order. */
const roleKeys = hierarchy.getRoles('organization').map((role) => [role, `${memberCountPrefix}${role}`] as const);

const [firstProductType, ...otherProductTypes] = appConfig.productEntityTypes;
/** The types below the organization as counter keys: the first product type, the channel types, the other products. */
const typeKeys = [firstProductType, ...appConfig.channelEntityTypes.filter((type) => type !== 'organization'), ...otherProductTypes].map(
  (type) => [type, `${entityCountPrefix}${type}`] as const,
);

/** The keys of a counter row that are not zero, by name: a receiver reads a missing one as zero. */
const nonZero = (counts: Record<string, number>, keys: readonly (readonly [string, string])[]) =>
  Object.fromEntries(keys.filter(([, key]) => counts[key]).map(([name, key]) => [name, counts[key]] as const));

/** One post of the app's counts, the contract a monitor reads; no field names a person. */
interface AppCountsBody {
  /** `appConfig.mode`, which the app's telemetry sends as `deployment.environment.name`. */
  environment: string;
  /** The public user count, `countPublicUsers`. */
  userCount: number;
  /** All organizations of counted tenants, also those past `maxListedOrganizations`. */
  organizationCount: number;
  /** Members at each organization role over every counted organization, zeros included. */
  memberCounts: Record<string, number>;
  /** Rows of each type below the organization over every counted organization, zeros included, in `typeKeys` order. */
  entityCounts: { type: string; count: number }[];
  /** The organizations with the most members, each with its roles and types that are not zero. */
  organizations: { id: string; name: string; memberCounts: Record<string, number>; entityCounts: Record<string, number> }[];
}

/** Counts the app at one snapshot: the totals and organizations of tenants of a counted kind, from the channel counters. */
export const countAppForPost = () =>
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
          environment: appConfig.mode,
          userCount,
          organizationCount,
          memberCounts: Object.fromEntries(roleKeys.map(([role, key]) => [role, sums.get(key) ?? 0])),
          entityCounts: typeKeys.map(([type, key]) => ({ type, count: sums.get(key) ?? 0 })),
          organizations: organizations.map(({ id, name, counts }) => ({
            id,
            name,
            memberCounts: nonZero(counts, roleKeys),
            entityCounts: nonZero(counts, typeKeys),
          })),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    ),
  );

/** Where the app's counts go, with `APP_COUNTS_KEY` as the bearer token. Undefined without an address or a key. */
export const appCountsDestination =
  appConfig.monitoring.countsUrl && env.APP_COUNTS_KEY ? { url: appConfig.monitoring.countsUrl, key: env.APP_COUNTS_KEY } : undefined;

const refusalSchema = z.object({ detail: z.string() });

/** Counts the app and posts the counts once, gzipped. A refusal or a failed request logs a warning and resolves. */
export async function postAppCounts({ url, key }: { url: string; key: string }) {
  const body = await gzipBody(JSON.stringify(await countAppForPost()));
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'content-encoding': 'gzip' },
      body,
      signal: AbortSignal.timeout(postTimeoutMs),
    });
  } catch (error) {
    log.warn('App counts: the post failed', { err: error });
    return;
  }
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) return;
  const detail = refusalSchema.safeParse(answer).data?.detail.slice(0, maxDetailLength);
  log.warn('App counts: the post was refused', { status: response.status, detail });
}
