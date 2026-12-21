// review:unreviewed

import type { ChannelEntityType } from 'shared';
import type { ChannelTable } from '#/db/utils/channel-relation-columns';
import { organizationsTable } from '#/modules/organization/organization-db';

/**
 * Channel tables by type (pinned; apps list theirs) as lazy getters for `channelRelationColumns`.
 * Listed here (not registered at runtime) because drizzle-kit loads `*-db.ts` files in isolation; `satisfies` catches missing types.
 */
export const channelTables = { organization: () => organizationsTable } satisfies Record<ChannelEntityType, () => ChannelTable>;
