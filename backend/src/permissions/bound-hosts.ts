import { getColumns } from 'drizzle-orm';
import type { AnyPgTable, PgColumn } from 'drizzle-orm/pg-core';
import { appConfig, bindingOf, boundHostIdOf, buildSubjectFromEntity, hierarchy, type SubjectForPermission } from 'shared';
import type { DbContext } from '#/core/context';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { getEntityTable } from '#/tables';

/**
 * The binding column of each bound type's table, checked once at load: a binding whose types are no products or whose
 * table lacks the column would refuse every read of the type.
 * @throws Error naming the binding
 */
const bindingColumns = new Map<AnyPgTable, PgColumn>(
  (appConfig.productBindings ?? []).map(({ boundProductType, hostProductType, column }) => {
    if (!hierarchy.isProduct(boundProductType) || !hierarchy.isProduct(hostProductType)) {
      throw new Error(`[Permission] productBindings: "${boundProductType}" and "${hostProductType}" must both be product types.`);
    }
    const table: AnyPgTable = getEntityTable(boundProductType);
    const bindingColumn: PgColumn | undefined = getColumns(table)[column];
    if (!bindingColumn) throw new Error(`[Permission] productBindings: the ${boundProductType} table has no "${column}" column.`);
    return [table, bindingColumn];
  }),
);

/** The column a table's rows name their host in, undefined for the table of a type no binding names. */
export const bindingColumnOf = (table: AnyPgTable): PgColumn | undefined => bindingColumns.get(table);

/**
 * The host rows the bound subjects among `subjects` name, as subjects by host id, read on the caller's connection. A
 * host that is gone or soft-deleted is absent, which `checkBoundAccess` refuses.
 */
export const findBoundHosts = async (ctx: DbContext, subjects: SubjectForPermission[]): Promise<Map<string, SubjectForPermission>> => {
  const idsByType = new Map<string, Set<string>>();
  for (const subject of subjects) {
    const hostId = boundHostIdOf(subject);
    const hostType = bindingOf(subject.entityType)?.hostProductType;
    if (hostId && hostType) idsByType.set(hostType, (idsByType.get(hostType) ?? new Set()).add(hostId));
  }

  const hosts = new Map<string, SubjectForPermission>();
  for (const [hostType, ids] of idsByType) {
    if (!hierarchy.isProduct(hostType)) continue;
    for (const row of await resolveEntities(ctx, { entityType: hostType, ids: [...ids] })) {
      hosts.set(row.id, buildSubjectFromEntity(hostType, row));
    }
  }
  return hosts;
};
