// review:unreviewed

import { and, eq, getColumns } from 'drizzle-orm';
import { type Access, checkAccess, type ProductEntityType, rowToCheck } from 'shared';
import { isSwitchOn } from 'shared/config-switch';
import type { DbContext, TenantDbContext } from '#/core/context';
import { visitorTenantRead } from '#/db/tenant-transaction';
import { shareTableOf } from '#/modules/entities/operations/share-product';
import { findSharedRows } from '#/modules/short-links/short-links-queries';

interface VisitorShareTarget {
  /** The link code the visitor presents. */
  code: string;
  entityType: ProductEntityType;
}

/**
 * Runs `read` in a visitor read of the organization whose shared `entityType` row holds `code`, which `find_shared_row`
 * resolves before any row is read; a visitor route specifies no organization.
 * @returns The first value `read` returns, or undefined when no shared row holds the code or every `read` returns undefined.
 */
export async function visitorShareRead<T>(
  ctx: DbContext,
  { code, entityType }: VisitorShareTarget,
  read: (readCtx: TenantDbContext) => Promise<T | undefined>,
): Promise<T | undefined> {
  for (const shared of await findSharedRows(ctx, code)) {
    if (shared.entityType !== entityType) continue;
    const result = await visitorTenantRead(shared.organizationId, read);
    if (result !== undefined) return result;
  }
  return undefined;
}

/** A whole shared row, whose other columns depend on its entity type. */
export type SharedRow = Record<string, unknown> & { id: string; createdBy: string | null; shareEndsAt: string | null };

/**
 * The shared row holding the link code the visitor presents, or undefined unless the permission engine lets the visitor read the row.
 * The row comes whole, for the server's own use: a visitor reads only the row's visitor view.
 */
export async function readSharedRow(readCtx: TenantDbContext, entityType: ProductEntityType, access: Access): Promise<SharedRow | undefined> {
  const code = 'visitor' in access ? access.linkCode : undefined;
  if (!code || !isSwitchOn({ product: entityType })) return undefined;

  const table = shareTableOf(entityType);
  const rows: SharedRow[] = await readCtx.var.db
    .select({ ...getColumns(table), id: table.id, createdBy: table.createdBy, shareEndsAt: table.shareEndsAt })
    .from(table)
    .where(and(eq(table.linkCode, code), eq(table.shared, true), eq(table.organizationId, readCtx.var.organizationId)))
    .limit(1);
  const row = rows.at(0);
  return row && checkAccess(access, 'read', rowToCheck(entityType, row)).allowed ? row : undefined;
}
