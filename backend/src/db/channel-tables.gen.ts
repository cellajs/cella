// Written by `pnpm modules:write` from the files in `backend/src/modules`: never edit it.

import type { ChannelEntityType } from 'shared';
import type { ChannelTable } from '#/db/utils/channel-relation-columns';
import { organizationsTable } from '#/modules/organization/organization-db';

/** Channel tables by type. Lazy getters: drizzle-kit loads each `*-db.ts` file by itself, before the tables it refers to. */
export const channelTables = {
  organization: () => organizationsTable,
} satisfies Record<ChannelEntityType, () => ChannelTable>;
