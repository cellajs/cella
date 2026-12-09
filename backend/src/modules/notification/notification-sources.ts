import { and, inArray, isNull, type SQL } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import type { ProductEntityType } from 'shared';
import type { DbOrTx } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import { publishedWhere } from '#/db/utils/draft-rows';
import type { productColumns } from '#/db/utils/product-columns';
import { servedColumns } from '#/db/utils/served-columns';
import type { ModuleNotifications, NotificationSubjectRow } from '#/lib/module';
import { onBackendModuleRegister } from '#/lib/module';
import { getEntityTable } from '#/tables';
import { log } from '#/utils/logger';

type ProductTable = AnyPgTable & Record<keyof Pick<ReturnType<typeof productColumns>, 'id' | 'name' | 'description' | 'deletedAt'>, PgColumn>;

/** A notification source a module registered for its product. */
export interface NotificationSource {
  entityType: ProductEntityType;
  declaration: ModuleNotifications;
}

/** `onBackendModuleRegister` replays modules registered before this file loaded: import order does not matter. */
const sources = new Map<ProductEntityType, NotificationSource>();

onBackendModuleRegister((module) => {
  if (!module.notifications) return;
  if (!module.productEntity) {
    log.error('Module declares notifications without productEntity; declaration ignored', { module: module.name });
    return;
  }
  const declaration = module.notifications === true ? {} : module.notifications;
  sources.set(module.productEntity, { entityType: module.productEntity, declaration });
});

/** The source a module declared for this product type; undefined when none did. */
export function getNotificationSource(entityType: ProductEntityType): NotificationSource | undefined {
  return sources.get(entityType);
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
