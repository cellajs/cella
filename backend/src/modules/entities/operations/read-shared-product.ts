import { and, eq } from 'drizzle-orm';
import { type Access, buildSubjectFromEntity, checkAccess, type ProductEntityType } from 'shared';
import { isSwitchOn } from 'shared/config-switch';
import type { TenantDbContext } from '#/core/context';
import { shareTableOf } from '#/modules/entities/operations/share-product';

/**
 * The row of `entityType` that holds the share code `access` presents, in the tenant `readCtx` reads, when the
 * permission engine opens it to that visitor: published, not deleted, its share not ended. Undefined for any other row
 * or access. The row comes whole, its code included, for the server's own use: a visitor reads its visitor view alone.
 * @param id - The row the share lookup named; any row of the tenant that holds the code when absent.
 */
export async function readSharedRow(
  readCtx: TenantDbContext,
  entityType: ProductEntityType,
  access: Access,
  id?: string,
): Promise<(Record<string, unknown> & { id: string }) | undefined> {
  const code = 'visitor' in access ? access.shareCode : undefined;
  if (!code || !isSwitchOn({ product: entityType })) return undefined;

  const table = shareTableOf(entityType);
  const [row]: Record<string, unknown>[] = await readCtx.var.db
    .select()
    .from(table)
    .where(and(eq(table.shareCode, code), eq(table.tenantId, readCtx.var.tenantId), id === undefined ? undefined : eq(table.id, id)))
    .limit(1);
  const rowId = row?.id;
  if (typeof rowId !== 'string') return undefined;

  const opened = checkAccess(access, 'read', buildSubjectFromEntity(entityType, { ...row, id: rowId })).allowed;
  return opened ? { ...row, id: rowId } : undefined;
}
