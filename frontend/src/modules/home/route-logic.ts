// review status:unreviewed

import { getTools } from '~/lib/placements';
import { meInvitationsQueryOptions } from '~/modules/me/query';
import { queryClient } from '~/query/query-client';

/** Holds the home page until its parts load: it renders whole and centers once. */
export async function homeLoader(): Promise<void> {
  await Promise.all([
    queryClient.query({ ...meInvitationsQueryOptions(), staleTime: 'static' }).catch(() => {}),
    ...getTools('home.sections').map((tool) => tool.preload?.().catch(() => {})),
  ]);
}
