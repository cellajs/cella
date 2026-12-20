// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { type Access, checkAccess, type ProductEntityType, rowToCheck } from 'shared';
import { isSwitchOn } from 'shared/config-switch';
import type { TenantDbContext } from '#/core/context';
import { shareTableOf } from '#/modules/entities/operations/share-product';

/**
 * The shared row holding the link code the visitor presents, or undefined unless the permission engine lets the visitor read the row.
 * The row comes whole, for the server's own use: a visitor reads only the row's visitor view.
 */
export async function readSharedRow(
  readCtx: TenantDbContext,
  entityType: ProductEntityType,
  access: Access,
): Promise<(Record<string, unknown> & { id: string }) | undefined> {
  const code = 'visitor' in access ? access.linkCode : undefined;
  if (!code || !isSwitchOn({ product: entityType })) return undefined;

  const table = shareTableOf(entityType);
  const [row]: Record<string, unknown>[] = await readCtx.var.db
    .select()
    .from(table)
    .where(and(eq(table.linkCode, code), eq(table.shared, true), eq(table.tenantId, readCtx.var.tenantId)))
    .limit(1);
  const rowId = row?.id;
  if (typeof rowId !== 'string') return undefined;

  const opened = checkAccess(access, 'read', rowToCheck(entityType, { ...row, id: rowId })).allowed;
  return opened ? { ...row, id: rowId } : undefined;
}
