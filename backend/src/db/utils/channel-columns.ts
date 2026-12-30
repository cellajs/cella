// review:unreviewed

import { sql } from 'drizzle-orm';
import { boolean, jsonb, text, varchar } from 'drizzle-orm/pg-core';
import type { ChannelEntityType } from 'shared';
import type { ToolsConfig } from 'shared/tools-config';
import { maxLength } from '#/db/utils/constraints';
import { channelPathSql } from '#/db/utils/path-column';
import { channelPublishedColumn } from '#/db/utils/published-column';
import { tenantEntityColumns } from '#/db/utils/tenant-entity-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';

/** The columns of every channel table. */
export const channelColumns = <T extends ChannelEntityType>(entityType: T) => ({
  ...tenantEntityColumns(entityType),
  /** Unique inside its organization, through `channelConstraints`; an organization's slug is unique across tenants. */
  slug: varchar({ length: maxLength.field }).notNull(),
  thumbnailUrl: varchar({ length: maxLength.url }),
  bannerUrl: varchar({ length: maxLength.url }),
  ...channelPublishedColumn,
  /** Closes the channel to writes; the archive route rejects organizations, which archive through their tenant. */
  archived: boolean().notNull().default(false),
  /** When an archived channel is removed with all it holds: set at its archive, null while it is open. */
  expiresAt: isoTimestamp(),
  /** Tool arrangement per slot, stored sparse: a missing slot renders the manifest defaults. */
  toolsConfig: jsonb().$type<ToolsConfig>().notNull().default({}),
  /** Root-first ID path, generated from the row's own id and its ancestor id columns. */
  path: text()
    .notNull()
    .generatedAlwaysAs(sql.raw(channelPathSql(entityType))),
});
