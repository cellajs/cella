// review:unreviewed

import { entityIdColumnKey, hierarchy } from 'shared';

/**
 * Channel ids an app requires on an attachment below the organization: a create body is parsed before sending.
 * Kept out of test-setup.ts: `vi.mock('shared')` factories import that file, and this file imports `shared`.
 */
export const requiredAttachmentHome = (organizationId: string) => {
  const nullable = hierarchy.getNullableAncestors('attachment');
  const columns = Object.fromEntries(
    hierarchy
      .getOrderedAncestors('attachment')
      .filter((type) => type !== 'organization' && !nullable.includes(type))
      .map((type, index) => [entityIdColumnKey(type), `01970000-0000-7000-8000-0000000001${String(index).padStart(2, '0')}`]),
  );
  return { columns, homeChannelId: hierarchy.resolveHomeId('attachment', { organizationId, ...columns }) ?? undefined };
};
