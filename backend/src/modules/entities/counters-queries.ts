// review:unreviewed

import { count, getTableName, sql } from 'drizzle-orm';
import { escapeLiteral } from 'pg';
import { type EntityType, entityIdColumnName, hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { homeIdSql } from '#/db/utils/home-channel';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import {
  entityCountHomePrefix,
  entityCountPrefix,
  forwardOnlyCounterKeySql,
  frontierPrefix,
  generationKey,
  lastCreatedPrefix,
  lastUpdatedPrefix,
  memberCountPrefix,
  memberPendingKey,
  memberTotalKey,
  plainCountKeySql,
  sequenceKey,
} from '#/modules/entities/counter-keys';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import { getEntityTable } from '#/tables';

const tableNameOf = (entityType: EntityType) => getTableName(getEntityTable(entityType));

// Exclude soft-deleted tombstones to match CDC's e:c: decrements.
const andExisting = (entityType: EntityType, alias: string) => (hasDeletedAt(getEntityTable(entityType)) ? ` AND ${alias}.deleted_at IS NULL` : '');

// Exclude unpublished drafts to match CDC counters.
const andPublished = (entityType: EntityType, alias: string) =>
  hasPublishedAt(getEntityTable(entityType)) ? ` AND ${alias}.published_at IS NOT NULL` : '';

/** A timestamp expression in epoch ms, the unit of CDC's activity times. */
const epochMs = (timestamp: string) => `FLOOR(EXTRACT(EPOCH FROM ${timestamp}) * 1000)::bigint`;

/** The condition that keeps a read to the listed organizations; null reads every organization. */
const inOrganizationsSql = (column: string, organizationIds: string[] | null): string => {
  if (!organizationIds) return 'TRUE';
  return organizationIds.length > 0 ? `${column} IN (${organizationIds.map((id) => escapeLiteral(id)).join(', ')})` : 'FALSE';
};

/** SELECTs of an `(id, organization_id)` row per existing channel of the organizations. */
const organizationChannelsSql = (organizationIds: string[] | null): string =>
  hierarchy.channelTypes
    .map((channelType) => {
      const organizationId = channelType === 'organization' ? 'id' : 'organization_id';
      return `SELECT id, ${organizationId} AS organization_id FROM ${tableNameOf(channelType)} WHERE ${inOrganizationsSql(organizationId, organizationIds)}`;
    })
    .join(' UNION ALL ');

/**
 * One SELECT of a `(channel_id, counts)` row per existing channel: the seed and CDC both recount through it to agree.
 * Each entity table is read once, grouped by its ancestor ids: every ancestor's count and the home's add up from those groups.
 * @param organizationIds - The organizations whose channels are counted; null counts every channel.
 */
const channelCountersSql = (organizationIds: string[] | null): string => {
  const groups: string[] = [];
  // SELECTs of `(channel_id, key, value)`: a null channel id or value is left out.
  const entries: string[] = [];

  // Every existing channel gets a row through its count of open invitations, zero included.
  const ofOrganizations = inOrganizationsSql('organization_id', organizationIds);
  entries.push(
    `SELECT c.id, '${memberPendingKey}', COUNT(i.id) FROM (${organizationChannelsSql(organizationIds)}) c
      LEFT JOIN invitations i ON i.channel_id = c.id AND ${inOrganizationsSql('i.organization_id', organizationIds)} AND i.status <> 'declined'
      GROUP BY c.id`,
    `SELECT channel_id, '${memberCountPrefix}' || role, COUNT(*) FROM memberships WHERE ${ofOrganizations} GROUP BY channel_id, role`,
    `SELECT channel_id, '${memberTotalKey}', COUNT(*) FROM memberships WHERE ${ofOrganizations} GROUP BY channel_id`,
  );

  // Tombstones stay part of the sequence frontier, matching CDC; MAX reads the `(organization_id, seq)` index directly.
  const maxSeq = (entityType: EntityType, where = '') =>
    `(SELECT MAX(t.seq) FROM ${tableNameOf(entityType)} t WHERE t.organization_id = o.id${where})`;
  const maxSeqs = hierarchy.productTypes.map((entityType) => maxSeq(entityType));
  const organizations = `organizations o WHERE ${inOrganizationsSql('o.id', organizationIds)}`;
  entries.push(`SELECT o.id, '${sequenceKey}', GREATEST(${[0, ...maxSeqs].join(', ')}) FROM ${organizations}`);

  // The organization's frontier, as in CDC: drafts are not range-fetchable and stay out; tombstones stay in.
  for (const entityType of hierarchy.productTypes) {
    entries.push(`SELECT o.id, '${frontierPrefix}${entityType}', ${maxSeq(entityType, andPublished(entityType, 't'))} FROM ${organizations}`);
  }

  for (const entityType of [...hierarchy.channelTypesBelowOrganization, ...hierarchy.productTypes]) {
    const columns = hierarchy.getOrderedAncestors(entityType).map((ancestor) => entityIdColumnName(ancestor));
    const groupBy = columns.map((column) => `t.${column}`).join(', ');
    // Mirrors CDC's e:li:h: activity timestamp source (publishedAt ?? createdAt).
    const createdAt = hasPublishedAt(getEntityTable(entityType)) ? 'COALESCE(t.published_at, t.created_at)' : 't.created_at';
    const times = hierarchy.isProduct(entityType) ? `, MAX(${createdAt}) AS created_at, MAX(t.updated_at) AS updated_at` : '';
    const grouped = `${tableNameOf(entityType)}_grouped`;
    groups.push(`${grouped} AS MATERIALIZED (
      SELECT ${groupBy}, COUNT(*) AS n${times} FROM ${tableNameOf(entityType)} t
      WHERE ${inOrganizationsSql('t.organization_id', organizationIds)}${andExisting(entityType, 't')}${andPublished(entityType, 't')} GROUP BY ${groupBy})`);

    // Count each row on every non-null ancestor ID, matching getEntityDeltas.
    for (const column of columns) {
      entries.push(`SELECT ${column}, '${entityCountPrefix}${entityType}', SUM(n)::bigint FROM ${grouped} GROUP BY ${column}`);
    }

    // Home count and activity timestamps go only to the deepest ancestor (home channel).
    const home = homeIdSql(entityType, 'g');
    entries.push(`SELECT ${home}, '${entityCountHomePrefix}${entityType}', SUM(n)::bigint FROM ${grouped} g GROUP BY 1`);
    if (!hierarchy.isProduct(entityType)) continue;
    entries.push(
      `SELECT ${home}, '${lastCreatedPrefix}${entityType}', ${epochMs('MAX(g.created_at)')} FROM ${grouped} g GROUP BY 1`,
      `SELECT ${home}, '${lastUpdatedPrefix}${entityType}', ${epochMs('MAX(g.updated_at)')} FROM ${grouped} g GROUP BY 1`,
    );
  }

  // Unsequenced rows carry a negative seq and are clamped to 0.
  return `${groups.length > 0 ? `WITH ${groups.join(',\n')}` : ''}
    SELECT entry.channel_id, jsonb_object_agg(entry.key, GREATEST(entry.value, 0)) AS counts
    FROM (${entries.join('\n      UNION ALL ')}) AS entry(channel_id, key, value)
    WHERE entry.channel_id IS NOT NULL AND entry.value IS NOT NULL
    GROUP BY entry.channel_id`;
};

/**
 * Computes channel counters from source tables without writing; run in REPEATABLE READ for a consistent snapshot.
 * @returns Counter keys and values keyed by channel ID; zero counts are omitted except open invitations.
 */
export const computeChannelCounters = async (ctx: DbContext): Promise<Map<string, Record<string, number>>> => {
  const result = await ctx.var.db.execute<{ channel_id: string; counts: Record<string, number> }>(sql.raw(channelCountersSql(null)));
  return new Map(result.rows.map((row) => [row.channel_id, row.counts]));
};

/**
 * Recomputes the channel counters of the organizations from source tables without lowering `sequence` or frontiers.
 * Last moves (`e:m:`) and the generation stay as stored: no source table holds them.
 * Run inside a single transaction so external readers never see zeroed counts.
 * @param organizationIds - The organizations whose channels are recounted; null recounts every channel.
 * @returns Total channel counter rows present after the recount.
 */
export const recountChannelCounters = async (ctx: DbContext, organizationIds: string[] | null) => {
  const { db } = ctx.var;
  // Zero plain counts first; the recount query emits only channels with matching rows.
  // The row of a removed channel stays as it is: nothing reads it, and the retention run may delete it meanwhile.
  await db.execute(
    sql.raw(`
    UPDATE channel_counters SET counts = counts || (
      SELECT COALESCE(jsonb_object_agg(k, 0), '{}'::jsonb) FROM jsonb_object_keys(counts) k WHERE ${plainCountKeySql('k')}
    )
    WHERE channel_id IN (SELECT id FROM (${organizationChannelsSql(organizationIds)}) c)
  `),
  );
  // A forward-only key keeps the stored value when higher: CDC may have handed out sequence values the count misses.
  await db.execute(
    sql.raw(`
    INSERT INTO channel_counters (channel_id, counts)
    ${channelCountersSql(organizationIds)}
    ON CONFLICT (channel_id) DO UPDATE SET
      counts = channel_counters.counts || EXCLUDED.counts || (
        SELECT COALESCE(jsonb_object_agg(k, GREATEST((channel_counters.counts->>k)::bigint, (EXCLUDED.counts->>k)::bigint)), '{}'::jsonb)
        FROM jsonb_object_keys(EXCLUDED.counts) k
        WHERE ${forwardOnlyCounterKeySql('k')} AND channel_counters.counts ? k
      )
  `),
  );

  const [{ channelRows }] = await db.select({ channelRows: count() }).from(channelCountersTable);
  return { channelRows };
};

/**
 * Writes the number of a sync counter rebuild on the counter row of each organization it covers.
 * @param organizationIds - The organizations of the rebuild; null writes every organization.
 */
export const writeGeneration = async (ctx: DbContext, organizationIds: string[] | null, generation: number): Promise<void> => {
  await ctx.var.db.execute(
    sql.raw(`
    INSERT INTO channel_counters (channel_id, counts)
    SELECT o.id, jsonb_build_object('${generationKey}', ${generation}::int) FROM organizations o WHERE ${inOrganizationsSql('o.id', organizationIds)}
    ON CONFLICT (channel_id) DO UPDATE SET counts = channel_counters.counts || EXCLUDED.counts
  `),
  );
};

/** Finds the organizations of existing channels; a channel that is gone gives none. */
export const findOrganizationIdsOfChannels = async (ctx: DbContext, channelIds: string[]): Promise<string[]> => {
  const { rows } = await ctx.var.db.execute<{ organization_id: string }>(
    sql`SELECT DISTINCT c.organization_id FROM (${sql.raw(organizationChannelsSql(null))}) c WHERE c.id = ANY(${sql.param(channelIds)}::uuid[])`,
  );
  return rows.map((row) => row.organization_id);
};

/**
 * Recomputes per-product view counts from `seen_by` within `appConfig.retention.activityDays`.
 * @returns Total product counter rows present after the recount.
 */
export const recountViewCounts = async (ctx: DbContext) => {
  const { db } = ctx.var;
  await db.delete(productCountersTable);
  await db.execute(
    sql.raw(`
    INSERT INTO product_counters (product_id, view_count)
    SELECT sb.product_id, COUNT(*)::int
    FROM seen_by sb
    GROUP BY sb.product_id
    ON CONFLICT (product_id) DO UPDATE SET
      view_count = EXCLUDED.view_count
  `),
  );
  const [{ productRows }] = await db.select({ productRows: count() }).from(productCountersTable);
  return { productRows };
};
