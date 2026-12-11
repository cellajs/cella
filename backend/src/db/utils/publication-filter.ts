// review status:unreviewed

import type { AnyPgTable } from 'drizzle-orm/pg-core';
import { appConfig } from 'shared';
import { hasPublishedAt } from '#/db/utils/draft-rows';

/** The draft boundary. Must match `publishedWhere`; `publication-filter.test.ts` pins the two together. */
export const publishedRowFilter = 'published_at IS NOT NULL';

/** Product tables only: a channel's `publishedAt` gates members, and its rows stay unfiltered for path sync. */
export function publicationRowFilter(
  entityType: string,
  table: AnyPgTable,
  productTypes: readonly string[] = appConfig.productEntityTypes,
): string | undefined {
  return productTypes.includes(entityType) && hasPublishedAt(table) ? publishedRowFilter : undefined;
}
