// review:unreviewed

import { count, getTableName, sql } from 'drizzle-orm';
import { appConfig, type EntityType, entityIdColumnName, hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import type { DbOrTx } from '#/db/db';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { forwardOnlyCounterKeySql, plainCountKeySql } from '#/modules/entities/counter-keys';
import { productCountersTable } from '#/modules/entities/product-counters-db';
import { getEntityTable } from '#/tables';

const tableNameOf = (entityType: EntityType) => getTableName(getEntityTable(entityType));

// Exclude soft-deleted tombstones to match CDC's e:c: decrements.
const andExisting = (entityType: EntityType, alias: string) => (hasDeletedAt(getEntityTable(entityType)) ? ` AND ${alias}.deleted_at IS NULL` : '');

// Exclude unpublished drafts to match CDC counters.
const andPublished = (entityType: EntityType, alias: string) =>
  hasPublishedAt(getEntityTable(entityType)) ? ` AND ${alias}.published_at IS NOT NULL` : '';

const countPair = (key: string, from: string, where: string) => `'${key}', COALESCE((SELECT COUNT(*) FROM ${from} WHERE ${where}), 0)`;

const membershipPairs = (alias: string, idColumn: string, channelType: string, channelRoles: readonly string[]) => [
  ...channelRoles.map((role) =>
    countPair(`m:c:${role}`, 'memberships cm', `cm.${idColumn} = ${alias}.id AND cm.channel_type = '${channelType}' AND cm.role = '${role}'`),
  ),
  countPair('m:c:total', 'memberships cm', `cm.${idColumn} = ${alias}.id AND cm.channel_type = '${channelType}'`),
  countPair('m:c:pending', 'invitations im', `im.${idColumn} = ${alias}.id AND im.channel_type = '${channelType}' AND im.status <> 'declined'`),
];

// Preserve higher stored values on forward-only keys (in-flight or deleted sequences).
const upsertChannelCounters = (db: DbOrTx, selectSql: string) =>
  db.execute(
    sql.raw(`
    INSERT INTO channel_counters (channel_key, counts, updated_at)
    ${selectSql}
    ON CONFLICT (channel_key) DO UPDATE SET
      counts = channel_counters.counts || EXCLUDED.counts || (
        SELECT COALESCE(jsonb_object_agg(k, GREATEST((channel_counters.counts->>k)::bigint, (EXCLUDED.counts->>k)::bigint)), '{}'::jsonb)
        FROM jsonb_object_keys(EXCLUDED.counts) k
        WHERE ${forwardOnlyCounterKeySql('k')} AND channel_counters.counts ? k
      ),
      updated_at = NOW()
  `),
  );

// Shared by seeding and CDC recounts to compute identical `(channel_key, counts)` rows.
const channelCounterSelects = (): string[] => {
  const selects: string[] = [];
  // Count each descendant on every non-null ancestor FK, matching getEntityDeltas.
  for (const channelType of hierarchy.channelTypes) {
    const idColumn = entityIdColumnName(channelType);
    const descendants = hierarchy.getOrderedDescendants(channelType);
    const allPairs = [
      ...membershipPairs('c', idColumn, channelType, hierarchy.getRoles(channelType)),
      ...descendants.map((descendant) =>
        countPair(
          `e:c:${descendant}`,
          `${tableNameOf(descendant)} e`,
          `e.${idColumn} = c.id${andExisting(descendant, 'e')}${andPublished(descendant, 'e')}`,
        ),
      ),
    ].join(', ');

    selects.push(`
      SELECT c.id, jsonb_build_object(${allPairs}), NOW()
      FROM ${tableNameOf(channelType)} c
    `);
  }

  // Include tombstones in the sequence max; unsequenced rows have negative `seq`.
  const sequenceMaxes = appConfig.productEntityTypes.map(
    (entityType) => `(SELECT MAX(t.seq) FROM ${tableNameOf(entityType)} t WHERE t.organization_id = o.id)`,
  );
  if (sequenceMaxes.length > 0) {
    selects.push(`
      SELECT o.id, jsonb_build_object('sequence', GREATEST(0, ${sequenceMaxes.join(', ')})), NOW()
      FROM organizations o
    `);
  }

  for (const entityType of appConfig.productEntityTypes) {
    const tableName = tableNameOf(entityType);
    // Organization frontier excludes drafts and includes tombstones, matching CDC.
    selects.push(`
      SELECT t.organization_id, jsonb_build_object('e:f:${entityType}', GREATEST(MAX(t.seq), 0)), NOW()
      FROM ${tableName} t
      WHERE t.organization_id IS NOT NULL${andPublished(entityType, 't')}
      GROUP BY t.organization_id
    `);

    const homeExpr = hierarchy.homeIdSql(entityType, 't');
    if (!homeExpr) continue;
    // Home node only, with no fan-out to ancestors.
    selects.push(`
      SELECT ${homeExpr}, jsonb_build_object('e:c:h:${entityType}', COUNT(*)::int), NOW()
      FROM ${tableName} t
      WHERE ${homeExpr} IS NOT NULL${andExisting(entityType, 't')}${andPublished(entityType, 't')}
      GROUP BY ${homeExpr}
    `);

    // Mirrors CDC's e:li:h: source (publishedAt ?? createdAt).
    const liSource = hasPublishedAt(getEntityTable(entityType)) ? 'COALESCE(t.published_at, t.created_at)' : 't.created_at';
    selects.push(`
      SELECT ${homeExpr}, jsonb_strip_nulls(jsonb_build_object(
        'e:li:h:${entityType}', FLOOR(EXTRACT(EPOCH FROM MAX(${liSource})) * 1000)::bigint,
        'e:lu:h:${entityType}', FLOOR(EXTRACT(EPOCH FROM MAX(t.updated_at)) * 1000)::bigint
      )), NOW()
      FROM ${tableName} t
      WHERE ${homeExpr} IS NOT NULL${andExisting(entityType, 't')}${andPublished(entityType, 't')}
      GROUP BY ${homeExpr}
    `);
  }

  // Count child channels at their direct parent channel, matching CDC.
  for (const channelType of hierarchy.channelTypes.filter((type) => type !== 'organization')) {
    const homeExpr = hierarchy.homeIdSql(channelType, 't');
    if (!homeExpr) continue;
    selects.push(`
      SELECT ${homeExpr}, jsonb_build_object('e:c:h:${channelType}', COUNT(*)::int), NOW()
      FROM ${tableNameOf(channelType)} t
      WHERE ${homeExpr} IS NOT NULL${andExisting(channelType, 't')}${andPublished(channelType, 't')}
      GROUP BY ${homeExpr}
    `);
  }

  return selects;
};

/**
 * Computes channel counters from source tables without writing; run in REPEATABLE READ for a consistent snapshot.
 * @returns Counter keys and values keyed by channel id.
 */
export const computeChannelCounters = async (ctx: DbContext): Promise<Map<string, Record<string, number>>> => {
  const counted = new Map<string, Record<string, number>>();
  for (const select of channelCounterSelects()) {
    const result = await ctx.var.db.execute<{ channel_key: string | null; counts: Record<string, number> }>(
      sql.raw(`SELECT q.channel_key::text AS channel_key, q.counts FROM (${select}) AS q(channel_key, counts, updated_at)`),
    );
    for (const { channel_key: channelKey, counts } of result.rows) {
      if (channelKey === null) continue;
      counted.set(channelKey, { ...counted.get(channelKey), ...counts });
    }
  }
  return counted;
};

/**
 * Recomputes all channel counters from source tables without lowering `sequence` or frontiers.
 * Run inside a single transaction so external readers never see zeroed counts.
 * @returns Total channel counter rows present after the recount.
 */
export const recountChannelCounters = async (ctx: DbContext) => {
  const { db } = ctx.var;
  // Zero plain counts first; the selects below only emit channels with matching rows.
  await db.execute(
    sql.raw(`
    UPDATE channel_counters SET counts = counts || (
      SELECT COALESCE(jsonb_object_agg(k, 0), '{}'::jsonb) FROM jsonb_object_keys(counts) k WHERE ${plainCountKeySql('k')}
    )
  `),
  );
  for (const select of channelCounterSelects()) await upsertChannelCounters(db, select);

  const [{ channelRows }] = await db.select({ channelRows: count() }).from(channelCountersTable);
  return { channelRows };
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
    INSERT INTO product_counters (product_id, product_type, view_count)
    SELECT sb.product_id, sb.product_type, COUNT(DISTINCT sb.user_id)::int
    FROM seen_by sb
    GROUP BY sb.product_id, sb.product_type
    ON CONFLICT (product_id) DO UPDATE SET
      view_count = EXCLUDED.view_count
  `),
  );
  const [{ productRows }] = await db.select({ productRows: count() }).from(productCountersTable);
  return { productRows };
};
