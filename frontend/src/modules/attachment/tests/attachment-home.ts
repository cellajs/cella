// review:unreviewed

import { entityIdColumnKey, hierarchy } from 'shared';

/**
 * Channel ids of an attachment below the organization, null for one it may hang above: a create body is parsed before sending.
 * Kept out of test-setup.ts: `vi.mock('shared')` factories import that file, and this file imports `shared`.
 */
export const requiredAttachmentHome = (organizationId: string) => {
  const nullable = hierarchy.getNullableAncestors('attachment');
  const columns = Object.fromEntries(
    hierarchy
      .getOrderedAncestors('attachment')
      .filter((type) => type !== 'organization')
      .map((type, index) => [
        entityIdColumnKey(type),
        nullable.includes(type) ? null : `01970000-0000-7000-8000-0000000001${String(index).padStart(2, '0')}`,
      ]),
  );
  return { columns, homeChannelId: hierarchy.resolveHomeId<string>('attachment', { organizationId, ...columns }) ?? undefined };
};
