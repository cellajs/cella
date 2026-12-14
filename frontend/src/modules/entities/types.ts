// review:unreviewed

import type { ChannelBase, UserMinimalBase } from 'sdk';
import type { ChannelEntityType, EntityRole, ProductEntityType } from 'shared';

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which enriched channels passed as Record<string, unknown> ask for
export type ChannelEnrichment = {
  /** Present on channels below the organization. */
  organizationId?: string;
  /** Written by cache enrichment on channels below the organization, once a list holds the organization. */
  organizationSlug?: string;
};

/** API base + frontend cache enrichment. Use `ChannelBase` from `sdk` for base fields only. */
export type EnrichedChannel = ChannelBase & ChannelEnrichment;

/** Loose enough to fit every channel's own `included.counts` shape. */
interface ChannelTileCounts {
  membership?: Partial<Record<EntityRole, number>> & { pending?: number; total: number };
  entities?: Partial<Record<ProductEntityType | ChannelEntityType, number>>;
  activity?: Partial<Record<ProductEntityType, { created: number | null }>>;
}

/** Fields beyond the channel base are optional: each `ChannelTile` part shows what is there. */
export type ChannelTileEntity = EnrichedChannel & {
  publishedAt?: string | null;
  description?: string | null;
  included?: { counts?: ChannelTileCounts; members?: Pick<UserMinimalBase, 'id' | 'name' | 'thumbnailUrl'>[] };
};
