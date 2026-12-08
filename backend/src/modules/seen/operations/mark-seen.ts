import { gt, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { SeenTrackedProductType } from 'shared';
import type { UserContext } from '#/core/context';
import { tenantContext } from '#/db/tenant-context';
import { hasDeletedAt } from '#/db/utils/audit-columns';
import { findSeenCandidates, insertSeenBy, type OrgScopedEntityTable, seenRecencySql, seenWindowStart } from '#/modules/seen/seen-queries';
import { readableRowsWhere } from '#/permissions/readable-rows';
import { getEntityTable } from '#/tables';
import { log } from '#/utils/logger';

/**
 * Records the rows the user newly saw and bumps their view counts; returns how many were new. Only rows the user may
 * read count, by the unseen counts' read scope, live rows only and drafts for their author, so the count never
 * confirms that a hidden row exists.
 */
export async function markSeenOp(ctx: UserContext, entityIds: string[], productType: SeenTrackedProductType) {
  const { user, organization } = ctx.var;

  log.debug(`markSeen: ${productType} x${entityIds.length} for org ${organization.id.slice(0, 8)} by ${user.id.slice(0, 8)}`);

  const entityTable = getEntityTable(productType);

  const orgTable = entityTable as OrgScopedEntityTable;
  const readable = readableRowsWhere(ctx, entityTable);

  const filters: SQL[] = [
    inArray(orgTable.id, entityIds),
    gt(seenRecencySql(orgTable), seenWindowStart()),
    or(readable.where, readable.ownDrafts) ?? sql`false`,
  ];
  if (hasDeletedAt(entityTable)) filters.push(isNull(entityTable.deletedAt));

  // Use tenantContext to set RLS session vars; entity tables have row-level security.
  const newCount = await tenantContext(ctx, async (txCtx) => {
    const productIds = await findSeenCandidates(txCtx, { productType, where: filters });
    log.debug(`markSeen: ${productIds.length}/${entityIds.length} valid entities`);
    if (productIds.length === 0) return 0;

    return insertSeenBy(txCtx, { userId: user.id, productType, productIds });
  });

  log.debug(`markSeen: ${newCount} newly seen`);
  return { newCount };
}
