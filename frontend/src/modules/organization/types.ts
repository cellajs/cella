import type { MembershipBase, Organization } from 'sdk';
import type { z } from 'zod';
import type { ChannelEnrichment } from '~/modules/entities/types';
import type { organizationsRouteSearchParamsSchema } from '~/modules/organization/search-params-schemas';

export type OrganizationsRouteSearchParams = z.infer<typeof organizationsRouteSearchParamsSchema>;

/** Organization with the ancestor slugs cache enrichment adds. */
export type EnrichedOrganization = Organization & ChannelEnrichment;

/** `role` holds a role the caller picked in the table, while the change saves. */
export type OrganizationRow = EnrichedOrganization & { role?: MembershipBase['role'] };
