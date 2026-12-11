// review status:unreviewed

import type { Organization } from 'sdk';
import type { ChannelEnrichment } from '~/modules/entities/types';

/** Organization with the ancestor slugs cache enrichment adds. */
export type EnrichedOrganization = Organization & ChannelEnrichment;
