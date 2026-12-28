// review:reviewed by:flipvanhaaren (2026-12-14, 2fa4d29c)

import { createFileRoute } from '@tanstack/react-router';
import { cachedChannelName } from '~/modules/entities/channel-route';
import { pageHead } from '~/utils/app-title';

/**
 * Any path without a static sibling route resolves here; an id that is no LTI tab leads to the landing tab.
 * It renders nothing: `LtiFrames` on the channel page shows the tab's frame, which outlives the route.
 */
export const Route = createFileRoute('/_app/@{$organizationSlug}/organization/$ltiTab')({
  head: ({ match }) => pageHead(cachedChannelName('organization', match.context.organizationId)),
});
