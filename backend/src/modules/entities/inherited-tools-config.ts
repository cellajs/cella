// review status:unreviewed

import { inArray, sql } from 'drizzle-orm';
import { hierarchy as appHierarchy, type ChannelEntityType, type EntityHierarchy, resolveHierarchy, toColumnName } from 'shared';
import { type ChannelSlot, storableSlots } from 'shared/placements';
import { mergeSlotArrangements, type SlotToolsConfig, type ToolsConfig } from 'shared/tools-config';
import type { ActorContext, DbContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';

/** A channel row with its ancestor id columns. */
type ArrangedRow = { id: string; toolsConfig?: ToolsConfig } & Record<string, unknown>;

/** When `orgGuard` ran, its organization saves reading the ancestor every row of the request shares. */
type InheritedLayerContext = DbContext & { var: Pick<ActorContext['var'], 'organization'> };

/** Per ancestor type, the ancestor ids the rows name and `known` lacks. */
export function ancestorIdsToRead(
  entityType: string,
  rows: readonly ArrangedRow[],
  known: ReadonlyMap<string, ToolsConfig>,
  entityHierarchy: EntityHierarchy = appHierarchy,
): Map<ChannelEntityType, string[]> {
  const { hierarchy } = resolveHierarchy({ hierarchy: entityHierarchy });
  const toRead = new Map<ChannelEntityType, string[]>();
  for (const type of hierarchy.getOrderedAncestors(entityType)) {
    const ids = new Set<string>();
    for (const row of rows) {
      const id = row[hierarchy.idColumnKeys[type]];
      if (typeof id === 'string' && !known.has(id)) ids.add(id);
    }
    if (ids.size) toRead.set(type, [...ids]);
  }
  return toRead;
}

/** Per slot the row may store, its ancestors' arrangements stacked organization first; unarranged slots are absent. */
export function inheritedLayer(
  entityType: string,
  row: ArrangedRow,
  configs: ReadonlyMap<string, ToolsConfig>,
  entityHierarchy: EntityHierarchy = appHierarchy,
): ToolsConfig {
  const { hierarchy } = resolveHierarchy({ hierarchy: entityHierarchy });
  const ancestorConfigs = hierarchy
    .getOrderedAncestors(entityType)
    .toReversed()
    .map((type) => {
      const id = row[hierarchy.idColumnKeys[type]];
      return typeof id === 'string' ? configs.get(id) : undefined;
    });

  const layer: ToolsConfig = {};
  for (const slot of storableSlots(entityType, entityHierarchy)) {
    const stacked = mergeSlotArrangements(...ancestorConfigs.map((config) => config?.[slot]));
    if (stacked) layer[slot] = stacked;
  }
  return layer;
}

/**
 * Each row's inherited layer, by row id: a response carries it since a reader can lack access to the ancestors.
 * It never holds an ancestor's arrangement of the ancestor's own pages.
 * @public
 */
export async function getInheritedToolsConfigs(
  ctx: InheritedLayerContext,
  entityType: ChannelEntityType,
  rows: readonly ArrangedRow[],
): Promise<Map<string, ToolsConfig>> {
  const known = new Map<string, ToolsConfig>();
  const { organization } = ctx.var;
  if (organization) known.set(organization.id, organization.toolsConfig);

  const toolsConfigColumn = sql.identifier(toColumnName('toolsConfig'));
  const selects = [...ancestorIdsToRead(entityType, rows, known)].map(([type, ids]) => {
    const table = channelTables[type]();
    return sql`SELECT ${table.id} AS id, ${toolsConfigColumn} AS "toolsConfig" FROM ${table} WHERE ${inArray(table.id, ids)}`;
  });
  if (selects.length) {
    const { rows: ancestors } = await ctx.var.db.execute<{ id: string; toolsConfig: ToolsConfig }>(sql.join(selects, sql` UNION ALL `));
    for (const { id, toolsConfig } of ancestors) known.set(id, toolsConfig);
  }

  return new Map(rows.map((row) => [row.id, inheritedLayer(entityType, row, known)]));
}

/**
 * The row's own arrangement of `slot` stacked over its ancestors' layer; the app's `arrangements` are not applied.
 * @public
 */
export async function getStackedSlotConfig(
  ctx: InheritedLayerContext,
  entityType: ChannelEntityType,
  row: ArrangedRow,
  slot: ChannelSlot,
): Promise<SlotToolsConfig | undefined> {
  const inherited = (await getInheritedToolsConfigs(ctx, entityType, [row])).get(row.id);
  return mergeSlotArrangements(inherited?.[slot], row.toolsConfig?.[slot]);
}
