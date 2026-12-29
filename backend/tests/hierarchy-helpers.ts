// review:unreviewed

import { getTableColumns, sql } from 'drizzle-orm';
import type { BatchCreateAttachmentsData } from 'sdk';
import { type ChannelEntityType, entityIdColumnKey, hierarchy } from 'shared';
import { memberRoleIn } from 'shared/testing/member-policy';
import { buildTestEntityHierarchyPlan, type TestEntityHierarchyPlan, toStrictHomePlan } from 'shared/testing/test-entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { getMaintenanceDb } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { buildInsertableProduct } from '#/mocks';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { getEntityTable } from '#/tables';

const quoteIdent = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

interface ExecutableDb {
  execute: (query: ReturnType<typeof sql>) => Promise<unknown>;
}

/** Inserts every channel row the plan declares; the organization row must already exist. */
export async function seedEntityHierarchy(
  db: ExecutableDb,
  plan: TestEntityHierarchyPlan,
  opts: { createdBy: string; slugPrefix: string },
): Promise<void> {
  for (const row of plan.seedChannelRows) {
    // Every ancestor id column is NOT NULL on channel tables.
    const ancestorNames = sql.join(
      row.ancestorColumns.map((column) => sql.raw(quoteIdent(column.columnName))),
      sql`, `,
    );
    const ancestorValues = sql.join(
      row.ancestorColumns.map((column) => sql`${column.id}`),
      sql`, `,
    );
    // The slug takes the id's random tail: a uuidv7 starts with a timestamp that rows seeded together share.
    await db.execute(sql`
      INSERT INTO ${getEntityTable(row.channelType)}
        (id, entity_type, name, slug, created_by, ${ancestorNames})
      VALUES (
        ${row.id}, ${row.channelType}, ${`${opts.slugPrefix} ${row.channelType}`},
        ${`${opts.slugPrefix}-${row.channelType}-${row.id.slice(-12)}`}, ${opts.createdBy}, ${ancestorValues}
      )
      ON CONFLICT (id) DO NOTHING
    `);
  }
}

/** Delete seeded context rows, children before parents. */
export async function cleanupEntityHierarchy(db: ExecutableDb, ...plans: TestEntityHierarchyPlan[]): Promise<void> {
  for (const row of plans.flatMap((plan) => plan.seedChannelRows).reverse()) {
    await db.execute(sql`DELETE FROM ${getEntityTable(row.channelType)} WHERE id = ${row.id}`);
  }
}

/** Seeds the channels down to an attachment's home, its deepest strict ancestor, and returns the plan. */
export async function seedAttachmentHome(org: { id: string }, createdBy: string) {
  const plan = toStrictHomePlan(
    buildTestEntityHierarchyPlan({ entityType: 'attachment', organizationId: org.id, makeChannelId: () => generateId() }),
  );
  await seedEntityHierarchy(getMaintenanceDb('test setup'), plan, { createdBy, slugPrefix: `home-${nanoid(6)}` });
  return plan;
}

const joinRole = (plan: TestEntityHierarchyPlan, channelType: ChannelEntityType) => {
  const role = memberRoleIn(channelType, plan.entityType);
  if (!role) throw new Error(`joinAttachmentHome: no ${channelType} role reads the channel and creates ${plan.entityType} where it may home`);
  return role;
};

/**
 * Joins `userId` to each seeded channel: a non-elevated organization role reaches no row below the organization.
 * `role` picks per channel type, as each type declares its own roles.
 */
export async function joinAttachmentHome(
  org: { id: string },
  plan: TestEntityHierarchyPlan,
  userId: string,
  role?: (channelType: ChannelEntityType) => string,
) {
  if (plan.seedChannelRows.length === 0) return;
  const rows = plan.seedChannelRows.map((row) => ({
    ...Object.fromEntries([...row.ancestorColumns.map((column) => [column.idKey, column.id]), [entityIdColumnKey(row.channelType), row.id]]),
    id: generateId(),
    organizationId: org.id,
    channelType: row.channelType,
    channelId: row.id,
    userId,
    role: role ? role(row.channelType) : joinRole(plan, row.channelType),
    displayOrder: 1,
    createdBy: userId,
  }));
  // The channel id columns come from the hierarchy, so the insert type needs a cast.
  await getMaintenanceDb('test setup')
    .insert(membershipsTable)
    .values(rows as (typeof membershipsTable.$inferInsert)[]);
  // A session cached before the join holds the bindings version the insert moved past
  invalidateCache.user(userId);
}

/** A create body's home column: the deepest channel in the plan's columns, empty when the home is the organization. */
export function homeColumns(plan: TestEntityHierarchyPlan): Record<string, string> {
  const home = hierarchy
    .getOrderedAncestors(plan.entityType)
    .find((type) => type !== 'organization' && plan.channelIdColumns[entityIdColumnKey(type)]);
  if (!home) return {};
  const key = entityIdColumnKey(home);
  return { [key]: plan.channelIdColumns[key] };
}

/** An attachment create body whose file is still local: a stored key must lie under the uploader's own prefix. */
export const attachmentBody = (
  id: string,
  plan: TestEntityHierarchyPlan,
  fields: Record<string, unknown> = {},
): BatchCreateAttachmentsData['body'][number] =>
  ({
    id,
    filename: 'file.pdf',
    contentType: 'application/pdf',
    size: 1024,
    keys: { original: `blob:http://localhost:3000/${id}` },
    ...homeColumns(plan),
    ...fields,
  }) as BatchCreateAttachmentsData['body'][number];

/** Inserts an attachment row `buildInsertableProduct` built, on the maintenance connection. */
export const insertAttachmentRow = (row: Record<string, unknown>) =>
  // buildInsertableProduct returns a config-derived Record, so the insert type needs a cast.
  getMaintenanceDb('test setup')
    .insert(attachmentsTable)
    .values(row as typeof attachmentsTable.$inferInsert);

/** Inserts a mocked attachment by `createdBy` in the plan's home: the mock's other writer ids reference no user row. */
export const insertAttachmentIn = (
  plan: TestEntityHierarchyPlan,
  columns: { id: string; createdBy: string } & Record<string, unknown>,
  key = columns.id,
) => insertAttachmentRow(buildInsertableProduct('attachment', { ...plan.channelIdColumns, updatedBy: null, deletedBy: null, ...columns }, key));

/** Inserts `count` attachments with `columns` in the plan's home: one mocked row, copied inside Postgres to keep 10,000 rows under a second. */
export async function insertAttachmentsIn(plan: TestEntityHierarchyPlan, count: number, columns: { createdBy: string } & Record<string, unknown>) {
  const id = generateId();
  await insertAttachmentIn(plan, { ...columns, id });

  // Unique per row: the database gives each copy its own
  const uniqueProps = ['id', 'linkCode', 'number'];
  const copied = Object.entries(getTableColumns(attachmentsTable)).filter(([prop, { generated }]) => !generated && !uniqueProps.includes(prop));
  const names = sql.join(
    copied.map(([, { name }]) => sql.identifier(name)),
    sql`, `,
  );
  await getMaintenanceDb('test setup').execute(
    sql`INSERT INTO ${attachmentsTable} (id, ${names}) SELECT gen_random_uuid(), ${names} FROM ${attachmentsTable}, generate_series(2, ${count}::int) WHERE id = ${id}`,
  );
}
