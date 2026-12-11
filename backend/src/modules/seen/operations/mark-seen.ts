// review status:unreviewed

import { gt, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { SeenTrackedProductType } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { tenantWrite } from '#/db/tenant-transaction';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { findSeenCandidates, insertSeenBy, type SeenProductTable, seenRecencySql, seenWindowStart } from '#/modules/seen/seen-queries';
import { listedProductsWhere, ownDraftsWhere } from '#/permissions/readable-rows';
import { getEntityTable } from '#/tables';
import { log } from '#/utils/logger';

/**
 * Records the rows the user newly saw and bumps their view counts; returns how many were new.
 * Only rows the user may read count: the count never confirms that a hidden row exists.
 */
export async function markSeenOp(ctx: UserContext & OrgContext, entityIds: string[], productType: SeenTrackedProductType) {
  const { user, organization } = ctx.var;

  log.debug(`markSeen: ${productType} x${entityIds.length} for org ${organization.id.slice(0, 8)} by ${user.id.slice(0, 8)}`);

  const entityTable = getEntityTable(productType);

  const orgTable = entityTable as SeenProductTable;

  const filters: SQL[] = [
    inArray(orgTable.id, entityIds),
    gt(seenRecencySql(orgTable), seenWindowStart()),
    or(listedProductsWhere(ctx, entityTable), ownDraftsWhere(ctx, entityTable)) ?? sql`false`,
  ];
  if (hasDeletedAt(entityTable)) filters.push(isNull(entityTable.deletedAt));

  // Entity tables have row-level security.
  const newCount = await tenantWrite(ctx, async (txCtx) => {
    const productIds = await findSeenCandidates(txCtx, { productType, where: filters });
    log.debug(`markSeen: ${productIds.length}/${entityIds.length} valid entities`);
    if (productIds.length === 0) return 0;

    return insertSeenBy(txCtx, { userId: user.id, productType, productIds });
  });

  log.debug(`markSeen: ${newCount} newly seen`);
  return { newCount };
}
