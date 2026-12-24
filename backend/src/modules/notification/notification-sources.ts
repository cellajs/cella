// review:unreviewed

import { and, inArray, isNull, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { DbOrTx } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import { publishedWhere } from '#/db/utils/draft-rows';
import type { productColumns } from '#/db/utils/product-columns';
import { servedColumns } from '#/db/utils/served-columns';
import { getProductModule } from '#/lib/module';
import type { NotificationKind } from '#/modules/notification/notification-kinds';
import { getEntityTable } from '#/tables';

type SubjectTable = AnyPgTable & Record<keyof Pick<ReturnType<typeof productColumns>, 'id' | 'name' | 'description' | 'deletedAt'>, PgColumn>;

/** A notification's subject row; modules return their own rows widened to this. */
export interface NotificationSubjectRow {
  id: string;
  createdBy: string | null;
  organizationId: string;
  /** Stored body; the fan-out reads mentions from it. */
  description?: string | null;
  [key: string]: unknown;
}

/** A would-be inbox row. */
export interface NotificationCandidate {
  userId: string;
  kind: NotificationKind;
}

/**
 * A product module's notification overrides; only its published, non-deleted rows are read as subjects.
 * A mention notifies only users of the row's organization who may read the row and were not told before.
 */
export interface ModuleNotifications<TRow extends NotificationSubjectRow = NotificationSubjectRow> {
  // Row readers are methods: a declaration typed to its module's `TRow` stays assignable to the product block's base type.
  /** Recipients beyond mentions, each with a notification kind. */
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  resolveRecipients?(tx: DbOrTx, row: TRow): Promise<NotificationCandidate[]>;
  /**
   * The row's thread: the row that groups its notifications, gives them their title in the inbox, instant email and digest, and
   * that their link opens. Defaults to the row's own id; a comment's thread is the row it belongs to.
   */
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  resolveThreadId?(row: TRow): string;
  /** False for a created row whose mentioned users were already told, e.g. a merge; defaults to true. */
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  readsMentionsOnCreate?(row: TRow): boolean;
  /** Display names for thread ids, read inside a tenant transaction. */
  loadThreadNames?: (tx: DbOrTx, ids: string[]) => Promise<Map<string, string>>;
}

/** The notifications a module declares for its product. */
export interface NotificationSource {
  entityType: ProductEntityType;
  declaration: ModuleNotifications;
}

/** Undefined for a product whose module declares no notifications. */
export function getNotificationSource(entityType: ProductEntityType): NotificationSource | undefined {
  const declaration = getProductModule(entityType)?.notifications;
  return declaration && { entityType, declaration };
}

/** Existing, published rows for the ids, with served columns only and the description only when `body` is set. */
export async function findSubjectRows(source: NotificationSource, tx: DbOrTx, ids: string[], { body = false } = {}) {
  const table: SubjectTable = getEntityTable(source.entityType);
  const { description, ...columns } = servedColumns(table);
  const rows = await tx
    .select(body ? { ...columns, description } : columns)
    .from(table)
    .where(existingRowsWhere(table, ids));
  // A product row satisfies NotificationSubjectRow; the generic table select is untyped.
  return rows as NotificationSubjectRow[];
}

async function loadThreadNames(source: NotificationSource, tx: DbOrTx, ids: string[]) {
  if (source.declaration.loadThreadNames) return source.declaration.loadThreadNames(tx, ids);
  const table: SubjectTable = getEntityTable(source.entityType);
  const rows = await tx.select({ id: table.id, name: table.name }).from(table).where(existingRowsWhere(table, ids));
  return new Map(rows.map((row) => [String(row.id), String(row.name ?? '')]));
}

// Product rows are read in a tenant transaction: on a bare connection the fail-closed RLS policy returns nothing.

interface SubjectRef {
  organizationId: string;
  productType: ProductEntityType;
  /** The subject or thread id; a ref with a null id is skipped. */
  id: string | null;
}

/** Display names for the refs' ids, keyed by id. */
export async function findThreadNames(refs: SubjectRef[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const { organizationId, productType, ids } of groupByOrganizationAndType(refs)) {
    const source = getNotificationSource(productType);
    if (!source) continue;
    const found = await tenantReadById(organizationId, (tx) => loadThreadNames(source, tx, ids));
    for (const [id, name] of found) names.set(id, name);
  }
  return names;
}

/** Groups the refs' ids per organization and entity type, for one tenant transaction and source read per group. */
export function groupByOrganizationAndType(refs: SubjectRef[]) {
  const groups = new Map<string, { organizationId: string; productType: ProductEntityType; ids: Set<string> }>();
  for (const { organizationId, productType, id } of refs) {
    if (!id) continue;
    const key = `${organizationId}:${productType}`;
    const group = groups.get(key) ?? { organizationId, productType, ids: new Set<string>() };
    group.ids.add(id);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({ ...group, ids: [...group.ids] }));
}

function existingRowsWhere(table: SubjectTable, ids: string[]): SQL | undefined {
  return and(inArray(table.id, ids), isNull(table.deletedAt), publishedWhere(table));
}
