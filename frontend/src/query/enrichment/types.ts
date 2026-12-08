import type { ChannelEnrichment } from '~/modules/entities/types';

export type EnrichableChannel = { id: string; slug: string } & ChannelEnrichment;

export interface EnrichableListData {
  pages: { results: EnrichableChannel[] }[];
}
