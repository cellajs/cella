// review status:unreviewed

import '~/query/tests/query-client-env';
import { hierarchy } from 'shared';
import { describe, expect, it, vi } from 'vitest';

// The options need placement ids only, but their module imports the router at load.
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ state: { matches: [] } }) }));

const { matchesCanonicalHome } = await import('~/query/lists/write-rows');
const { attachmentsCanonicalOptions } = await import('~/modules/attachment/query');

const tenantId = 'tenant-1';
const organizationId = 'org-1';

/** The splice places rows only under `keys.list.home`, and the registry never sees which key a module caches under. */
describe('product canonical options cache under a splice-able home key', () => {
  const attachmentsLiveBelowOrganization = hierarchy.possibleHomeChannels('attachment').some((type) => type !== 'organization');
  const attachmentKey = attachmentsCanonicalOptions({ tenantId, organizationId }).queryKey;

  it.runIf(!attachmentsLiveBelowOrganization)('attachment at org depth', () => {
    expect(matchesCanonicalHome(attachmentKey, organizationId, organizationId)).toBe(true);
  });

  // An org-wide list over several home channels needs a filtered key, which sync invalidates.
  it.runIf(attachmentsLiveBelowOrganization)('attachment below the organization: the org-wide list under a filtered key', () => {
    expect(matchesCanonicalHome(attachmentKey, organizationId, organizationId)).toBe(false);
    expect(attachmentKey.slice(2).some((segment) => typeof segment === 'object' && segment !== null)).toBe(true);
  });
});
