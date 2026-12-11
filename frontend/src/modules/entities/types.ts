// review status:unreviewed

import type { ChannelBase, UserMinimalBase } from 'sdk';
import type { ChannelEntityType, EntityRole, ProductEntityType } from 'shared';

/** Ancestor channel slugs, populated by cache enrichment. */
export type AncestorSlugs = Partial<Record<ChannelEntityType, string>>;

export type ChannelEnrichment = {
  /** Present on channels below the organization. */
  organizationId?: string;
  ancestorSlugs?: AncestorSlugs;
};

/** API base + frontend cache enrichment. Use `ChannelBase` from `sdk` for base fields only. */
export type EnrichedChannel = ChannelBase & ChannelEnrichment;

/** Loose enough to fit every channel's own `included.counts` shape. */
type ChannelTileCounts = {
  membership?: Partial<Record<EntityRole, number>> & { pending?: number; total: number };
  entities?: Partial<Record<ProductEntityType | ChannelEntityType, number>>;
  activity?: Partial<Record<ProductEntityType, { created: number | null }>>;
};

/** Fields beyond the channel base are optional: each `ChannelTile` part shows what is there. */
export type ChannelTileEntity = EnrichedChannel & {
  publishedAt?: string | null;
  description?: string | null;
  included?: { counts?: ChannelTileCounts; members?: Pick<UserMinimalBase, 'id' | 'name' | 'thumbnailUrl'>[] };
};
