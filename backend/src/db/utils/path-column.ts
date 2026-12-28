// review:unreviewed

import { type EntityHierarchy, entityIdColumnName, hierarchy } from 'shared';

/** SQL twin of `hierarchy.resolvePath` on a channel row, for the generated path column; the path parity tests keep both identical. */
export const channelPathSql = (entityType: string, h: EntityHierarchy = hierarchy): string => {
  const [root, ...deeper] = h.getOrderedAncestors(entityType).map(entityIdColumnName).toReversed();
  if (root === undefined) return `"id"::text`;
  return [`"${root}"::text`, ...deeper.map((column) => `COALESCE('/' || "${column}"::text, '')`), `'/' || "id"::text`].join(' || ');
};
