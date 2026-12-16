// review:reviewed by:flipvanhaaren (2026-12-16, 9464a5aa)

import { getTools, resolvePlacementList } from '~/lib/placements';
import { meInvitationsQueryOptions } from '~/modules/me/query';
import { queryClient } from '~/query/query-client';

/** Holds the home page until its parts load: it renders whole and centers once. */
export async function homeLoader(): Promise<void> {
  await Promise.all([
    queryClient.query({ ...meInvitationsQueryOptions(), staleTime: 'static' }).catch(() => {}),
    ...resolvePlacementList('home.sections', getTools('home.sections')).map((tool) => tool.preload?.().catch(() => {})),
  ]);
}
