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

type ProductTable = AnyPgTable & Record<keyof Pick<ReturnType<typeof productColumns>, 'id' | 'name' | 'description' | 'deletedAt'>, PgColumn>;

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
  /** Grouping/deep-link context id for a row (e.g. the host thread); defaults to the row's own id. */
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  resolveContextId?(row: TRow): string;
  /** False for a created row whose mentioned users were already told, e.g. a merge; defaults to true. */
  // biome-ignore lint/style/useConsistentMethodSignatures: a registry holds this for any row, which the method form's looser parameter check allows
  readsMentionsOnCreate?(row: TRow): boolean;
  /** Display names for context ids, read inside a tenant transaction. */
  loadContextNames?: (tx: DbOrTx, ids: string[]) => Promise<Map<string, string>>;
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

/** Live, published rows for the ids, with served columns only and the description only when `body` is set. */
export async function findSubjectRows(source: NotificationSource, tx: DbOrTx, ids: string[], { body = false } = {}) {
  const table = productTable(source.entityType);
  const { description, ...columns } = servedColumns(table);
  const rows = await tx
    .select(body ? { ...columns, description } : columns)
    .from(table)
    .where(liveRowsWhere(table, ids));
  // A product row satisfies NotificationSubjectRow; the generic table select is untyped.
  return rows as NotificationSubjectRow[];
}

async function loadContextNames(source: NotificationSource, tx: DbOrTx, ids: string[]) {
  if (source.declaration.loadContextNames) return source.declaration.loadContextNames(tx, ids);
  const table = productTable(source.entityType);
  const rows = await tx.select({ id: table.id, name: table.name }).from(table).where(liveRowsWhere(table, ids));
  return new Map(rows.map((row) => [String(row.id), String(row.name ?? '')]));
}

// Product rows are read in a tenant transaction: on a bare connection the fail-closed RLS policy returns nothing.

interface SubjectRef {
  tenantId: string;
  productType: ProductEntityType;
  /** The subject or context id; a ref with a null id is skipped. */
  id: string | null;
}

/** Display names for the refs' ids, keyed by id. */
export async function findContextNames(refs: SubjectRef[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const { tenantId, productType, ids } of groupByTenantAndType(refs)) {
    const source = getNotificationSource(productType);
    if (!source) continue;
    const found = await tenantReadById(tenantId, (tx) => loadContextNames(source, tx, ids));
    for (const [id, name] of found) names.set(id, name);
  }
  return names;
}

/** Groups the refs' ids per tenant and entity type, for one tenant transaction and source read per group. */
export function groupByTenantAndType(refs: SubjectRef[]) {
  const groups = new Map<string, { tenantId: string; productType: ProductEntityType; ids: Set<string> }>();
  for (const { tenantId, productType, id } of refs) {
    if (!id) continue;
    const key = `${tenantId}:${productType}`;
    const group = groups.get(key) ?? { tenantId, productType, ids: new Set<string>() };
    group.ids.add(id);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({ ...group, ids: [...group.ids] }));
}

// Product tables all carry productColumns; the registry types them as a union of concrete tables.
function productTable(entityType: ProductEntityType): ProductTable {
  return getEntityTable(entityType) as ProductTable;
}

function liveRowsWhere(table: ProductTable, ids: string[]): SQL | undefined {
  return and(inArray(table.id, ids), isNull(table.deletedAt), publishedWhere(table));
}
