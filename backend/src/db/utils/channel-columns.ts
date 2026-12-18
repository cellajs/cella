// review:unreviewed

import { sql } from 'drizzle-orm';
import { boolean, jsonb, type PgColumn, text, unique, varchar } from 'drizzle-orm/pg-core';
import { type ChannelEntityType, hierarchy } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import { maxLength } from '#/db/utils/constraints';
import { channelPublishedColumn } from '#/db/utils/published-column';
import { tenantEntityColumns } from '#/db/utils/tenant-entity-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/** The columns of every channel table. */
export const channelColumns = <T extends ChannelEntityType>(entityType: T) => ({
  ...tenantEntityColumns(entityType),
  /** Unique inside its tenant alone, through `channelSlugConstraints`. */
  slug: varchar({ length: maxLength.field }).notNull(),
  thumbnailUrl: varchar({ length: maxLength.url }),
  bannerUrl: varchar({ length: maxLength.url }),
  ...channelPublishedColumn,
  /** Closes the channel to writes; the archive route refuses an organization, which archives through its tenant. */
  archived: boolean().notNull().default(false),
  /** When an archived channel is removed with all it holds: set at its archive, null while it is open. */
  expiresAt: isoTimestamp(),
  /** Tool arrangement per slot, stored sparse: a missing slot renders the manifest defaults. */
  toolsConfig: jsonb().$type<ToolsConfig>().notNull().default({}),
  /** Root-first ID path, generated from the row's own id and its ancestor id columns. */
  path: text().generatedAlwaysAs(sql.raw(hierarchy.pathColumnSql(entityType))),
});

/** A slug is unique per tenant: a slug check or create in one tenant tells nothing about another's. */
export const channelSlugConstraints = (tableName: string, table: { tenantId: PgColumn; slug: PgColumn }) => [
  unique(`${tableName}_tenant_id_slug_key`).on(table.tenantId, table.slug),
];
