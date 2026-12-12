// review status:unreviewed

import type { Organization } from 'sdk';
import type { ChannelEnrichment } from '~/modules/entities/types';

/** Organization as a cached channel row; enrichment adds `organizationSlug` to a channel below it. */
export type EnrichedOrganization = Organization & ChannelEnrichment;
