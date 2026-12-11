// review status:unreviewed

import type { EntityType } from 'shared';

export type RowBase = { id: string };

/** An org-scoped entity that can be inserted into a canonical home list. */
export type OrgRow = RowBase & { entityType: EntityType; organizationId: string };
