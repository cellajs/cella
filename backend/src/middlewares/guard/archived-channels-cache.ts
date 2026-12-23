// review:unreviewed

import { sql } from 'drizzle-orm';
import { entityIdColumnName } from 'shared';
import type { DbContext } from '#/core/context';
import { channelTables } from '#/db/channel-tables.app';
import { TTLCache } from '#/lib/ttl-cache';

const archivedChannelCache = new TTLCache<ReadonlySet<string>>({ maxEntries: 5000, defaultTtlMs: 10_000 });

const noArchivedChannels: ReadonlySet<string> = new Set();

/** Read per call, never at module load, as `channel-tables.app.ts` asks. */
const tablesBelowOrganization = () =>
  Object.entries(channelTables)
    .filter(([channelType]) => channelType !== 'organization')
    .map(([, table]) => table());

/** The organization's archived channel ids, cached for 10 seconds. */
export const loadArchivedChannelIds = (ctx: DbContext, organizationId: string): Promise<ReadonlySet<string>> => {
  const tables = tablesBelowOrganization();
  if (!tables.length) return Promise.resolve(noArchivedChannels);

  return archivedChannelCache.load(organizationId, async () => {
    const organizationColumn = sql.identifier(entityIdColumnName('organization'));
    const selects = tables.map((table) => sql`SELECT id FROM ${table} WHERE ${organizationColumn} = ${organizationId} AND archived = true`);
    const { rows } = await ctx.var.db.execute<{ id: string }>(sql.join(selects, sql` UNION ALL `));
    return new Set(rows.map(({ id }) => id));
  });
};

/** After a channel of the organization is archived or unarchived. */
export const dropArchivedChannelIds = (organizationId: string): void => {
  archivedChannelCache.delete(organizationId);
};
