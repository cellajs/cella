// review:unreviewed

import '~/query/tests/query-client-env';
import { describe, expect, it, vi } from 'vitest';

// The options need home ids only, but their module imports the router at load.
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ state: { matches: [] } }) }));

const { matchesCanonicalHome } = await import('~/query/lists/write-rows');
const { attachmentsCanonicalOptions } = await import('~/modules/attachment/query');

const organizationId = 'org-1';

/** The splice places rows only under `keys.list.home` and `keys.list.all`, and the registry never sees which key a module caches under. */
describe('product canonical options cache under a key sync splices into', () => {
  it('attachments of the organization and of any channel below it', () => {
    const attachmentKey = attachmentsCanonicalOptions({ organizationId }).queryKey;
    for (const homeChannelId of [organizationId, 'channel-1']) expect(matchesCanonicalHome(attachmentKey, organizationId, homeChannelId)).toBe(true);
  });
});
