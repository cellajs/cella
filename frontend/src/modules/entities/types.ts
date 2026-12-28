// review:unreviewed

import type { ChannelBase, Organization } from 'sdk';

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which enriched channels passed as Record<string, unknown> ask for
export type ChannelEnrichment = {
  /** Present on channels below the organization. */
  organizationId?: string;
  /** Written by cache enrichment on channels below the organization, once a list holds the organization. */
  organizationSlug?: string;
};

/** API base + frontend cache enrichment. Use `ChannelBase` from `sdk` for base fields only. */
export type EnrichedChannel = ChannelBase & ChannelEnrichment;

/** A channel and its organization; without `organizationId` the channel is the organization. */
export type OrgChannel = Pick<EnrichedChannel, 'id' | 'entityType' | 'organizationId'>;

/** Fits every channel: each other channel lies below the organization, whose counts include all their types. */
export interface ChannelIncluded extends Pick<Organization['included'], 'membership' | 'members'> {
  counts?: Pick<NonNullable<Organization['included']['counts']>, 'membership' | 'entities' | 'entitiesSelf' | 'activity'>;
}

/** Fields beyond the channel base are optional: each `ChannelTile` part shows what is there. */
export type ChannelTileEntity = EnrichedChannel & {
  publishedAt?: string | null;
  description?: string | null;
  included?: ChannelIncluded;
};
