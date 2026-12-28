// review:unreviewed

import type { EntityType, ProductEntityType } from 'shared';

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which the cache helpers' Record<string, unknown> rows ask for
export type RowBase = { id: string };

/** An org-scoped entity that can be inserted into a canonical home list. */
export interface OrgRow extends RowBase {
  entityType: EntityType;
  organizationId: string;
}

export interface ProductRow extends OrgRow {
  entityType: ProductEntityType;
}
