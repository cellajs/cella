// review:reviewed by:flipvanhaaren (2026-12-12, 972bda62)

import type { ChannelEntityType } from 'shared';
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';
import type { BackgroundFillPlace, BackgroundFillQuery } from '~/query/sync/background-fill';

/** The product lists the background fill primes per channel type, beside the channel's members. */
export const backgroundFillQueries = {
  organization: ({ tenantId, organizationId }) => [attachmentsCanonicalOptions({ tenantId, organizationId })],
} satisfies Record<ChannelEntityType, (place: BackgroundFillPlace) => BackgroundFillQuery[]>;
