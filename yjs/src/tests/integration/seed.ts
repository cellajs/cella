import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { appConfig, type ChannelEntityType, hierarchy, toColumnName, toTableName, type YjsDocKey, type YjsDocScope } from 'shared';
import type { TestEntityHierarchyPlan } from 'shared/testing/entity-hierarchy';
import { memberRoleIn } from 'shared/testing/member-policy';
import { testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { createPgConnection, type Tx, transactionOpenedWith } from '#/db/create-connection';
import { tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { descriptionToUpdate } from '#/modules/yjs/helpers/description-update';
import type { YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog, mergeState } from '#/modules/yjs/helpers/yjs-state';
import { type AppendResult, appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { findYjsDocument } from '#/modules/yjs/yjs-queries';
import { findDocument } from '../../data/storage';

// Seeds rows as the superuser (bypassing RLS) for the relay's integration tests, whose code under test connects as yjs_role.

// The API's writes run on its own login, the runtime role, beside the relay's pool.
const backendDb = createPgConnection(testRuntimeDatabaseUrl, { name: 'yjs-test-backend', max: 2 });

/** Runs `fn` in a tenant transaction as the API opens one, on the runtime role. */
export function asBackend<T>(tenantId: string, fn: (tx: Tx) => Promise<T>, { includeDeleted = false } = {}): Promise<T> {
  return transactionOpenedWith(backendDb, tenantTransactionOpening({ tenantId, includeDeleted }, false), fn);
}

function quoteIdent(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export async function seedEntityHierarchy(client: pg.Client, plan: TestEntityHierarchyPlan, tenantId: string, createdBy: string, slugPrefix: string) {
  for (const row of plan.seedChannelRows) {
    // Every ancestor id column is NOT NULL on nested channel tables, so seed all of them, not only the parent.
    const columns = ['id', 'tenant_id', 'entity_type', 'name', 'slug', 'created_by', ...row.ancestorColumns.map((column) => column.columnName)];
    const values = [
      row.id,
      tenantId,
      row.channelType,
      `Authz ${row.channelType}`,
      `${slugPrefix}-${row.channelType}-${row.id.slice(0, 8)}`,
      createdBy,
      ...row.ancestorColumns.map((column) => column.id),
    ];
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

    await client.query(
      `INSERT INTO ${quoteIdent(row.tableName)} (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders}) ON CONFLICT (id) DO NOTHING`,
      values,
    );
  }
}

async function cleanupEntityHierarchy(client: pg.Client, plans: TestEntityHierarchyPlan[]) {
  for (const row of plans.flatMap((plan) => plan.seedChannelRows).reverse()) {
    await client.query(`DELETE FROM ${quoteIdent(row.tableName)} WHERE id = $1`, [row.id]);
  }
}

export async function seedUser(client: pg.Client, id: string, suffix: string) {
  // users.id is a foreign key to actors.id, so the actor row comes first
  await client.query("INSERT INTO actors (id, kind) VALUES ($1, 'user') ON CONFLICT (id) DO NOTHING", [id]);
  await client.query('INSERT INTO users (id, name, slug, email) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING', [
    id,
    `YJS Authz ${suffix}`,
    `yjs-authz-${suffix}-${id.slice(0, 8)}`,
    `yjs-authz-${suffix}-${id.slice(0, 8)}@example.com`,
  ]);
}

/** A tenant and its organization (one per tenant). */
export async function seedOrg(client: pg.Client, tenantId: string, orgId: string, slug: string) {
  await client.query('INSERT INTO tenants (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [tenantId, `Authz ${tenantId}`]);
  await client.query('INSERT INTO organizations (id, tenant_id, slug, name, short_name) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING', [
    orgId,
    tenantId,
    slug,
    `Authz ${slug}`,
    slug.slice(0, 4),
  ]);
}

export async function seedMembership(
  client: pg.Client,
  tenantId: string,
  orgId: string,
  userId: string,
  role: string = hierarchy.getMostPrivilegedRole('organization'),
) {
  await client.query(
    `INSERT INTO memberships (id, tenant_id, channel_type, channel_id, organization_id, user_id, role, created_by, display_order)
     VALUES ($1, $2, 'organization', $3, $3, $4, $5, $4, 1)
     ON CONFLICT (tenant_id, user_id, channel_id) DO NOTHING`,
    [randomUUID(), tenantId, orgId, userId, role],
  );
}

/** A role of the channel's own type: the least organization role need not be one. */
const joinRole = (plan: TestEntityHierarchyPlan, channelType: ChannelEntityType) => {
  const role = memberRoleIn(channelType, plan.entityType);
  if (!role) throw new Error(`No ${channelType} role reads the channel and creates ${plan.entityType} where it may home`);
  return role;
};

/**
 * Makes `userId` a member of every channel the plan seeded, at `role` or else at `memberRoleIn` each. Below the
 * organization a member who is not elevated reaches a row through these memberships alone. None in the template, whose
 * plans seed no channel.
 */
export async function joinAttachmentHome(
  client: pg.Client,
  tenantId: string,
  orgId: string,
  plan: TestEntityHierarchyPlan,
  userId: string,
  role?: string,
) {
  for (const row of plan.seedChannelRows) {
    const fields = new Map<string, unknown>([
      ['id', randomUUID()],
      ['tenant_id', tenantId],
      ['channel_type', row.channelType],
      ['channel_id', row.id],
      ['organization_id', orgId],
      ['user_id', userId],
      ['role', role ?? joinRole(plan, row.channelType)],
      ['created_by', userId],
      ['display_order', 1],
    ]);
    for (const column of row.ancestorColumns) fields.set(column.columnName, column.id);
    fields.set(toColumnName(appConfig.entityIdColumnKeys[row.channelType]), row.id);
    const placeholders = [...fields.keys()].map((_, i) => `$${i + 1}`).join(', ');
    await client.query(
      `INSERT INTO memberships (${[...fields.keys()].map(quoteIdent).join(', ')}) VALUES (${placeholders}) ON CONFLICT (tenant_id, user_id, channel_id) DO NOTHING`,
      [...fields.values()],
    );
  }
}

export async function seedAttachment(client: pg.Client, id: string, tenantId: string, plan: TestEntityHierarchyPlan, createdBy: string) {
  const columns = [
    'id',
    'tenant_id',
    'created_by',
    ...plan.sqlChannelColumns.map(({ columnName }) => columnName),
    'bucket_name',
    'filename',
    'content_type',
    'size',
    'keys',
    'stx',
  ];
  const values = [
    id,
    tenantId,
    createdBy,
    ...plan.sqlChannelColumns.map(({ id: channelId }) => channelId),
    'authz-bucket',
    'authz.pdf',
    'application/pdf',
    '1024',
    JSON.stringify({ original: `authz/${id}.pdf` }),
    JSON.stringify({ mutationId: id, sourceId: 'test', fieldTimestamps: {} }),
  ];
  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

  await client.query(`INSERT INTO attachments (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders}) ON CONFLICT (id) DO NOTHING`, values);
}

/**
 * Deletes what the seed helpers and the relay wrote in `tenantIds`, and the seeded users. One transaction: the
 * organization-keeps-an-admin check is deferred to commit, when the organizations are gone too.
 */
export async function cleanupSeed(
  client: pg.Client,
  { tenantIds, userIds = [], plans = [] }: { tenantIds: string[]; userIds?: string[]; plans?: TestEntityHierarchyPlan[] },
) {
  await client.query('BEGIN');
  for (const table of ['yjs_updates', 'yjs_documents', 'attachments', 'memberships']) {
    await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::text[])`, [tenantIds]);
  }
  await cleanupEntityHierarchy(client, plans);
  await client.query('DELETE FROM organizations WHERE tenant_id = ANY($1::text[])', [tenantIds]);
  await client.query('COMMIT');
  await client.query('DELETE FROM tenants WHERE id = ANY($1::text[])', [tenantIds]);
  await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  await client.query('DELETE FROM actors WHERE id = ANY($1::uuid[])', [userIds]);
}

/** A document as the relay stored it: its base with every logged row merged in; null when it holds nothing. */
export async function storedState(doc: YjsDocKey): Promise<Uint8Array | null> {
  const document = await findDocument(doc);
  return mergeState(
    document?.base ?? null,
    (document?.rows ?? []).map((row) => row.payload),
  );
}

/** Inserts a document row holding `state`, as a seed would, and returns its generation. */
export async function insertDocument(client: pg.Client, scope: YjsDocScope, state: Uint8Array): Promise<string> {
  const { rows } = await client.query<{ generation: string }>(
    `INSERT INTO yjs_documents (entity_type, entity_id, tenant_id, organization_id, state)
     VALUES ($1, $2, $3, $4, $5) RETURNING generation`,
    [scope.entityType, scope.entityId, scope.tenantId, scope.organizationId, Buffer.from(state)],
  );
  return rows[0].generation;
}

/** The update an outside write of `description` makes to a document as `read` holds it: what the backend appends. */
export function outsideUpdate(read: YjsDocumentRead, description: string): Uint8Array {
  const update = descriptionToUpdate(mergeLog(read.base, read.rows).state, description);
  if (!update) throw new Error('The description changes nothing');
  return update;
}

/** Appends an outside write's update as the backend does: a server-origin row, notified unless `notify` is false. */
export function appendOutsideWrite(scope: YjsDocScope, update: Uint8Array, generation: string, notify = true): Promise<AppendResult> {
  return asBackend(scope.tenantId, (tx) => appendYjsUpdate({ var: { db: tx } }, { doc: scope, update, userId: null, generation, notify }));
}

/**
 * A client's update pushed over HTTP, as the API's push makes it: appended under its sender in a transaction that
 * notifies nothing, then, unless `notice` is false, announced in one notification after the commit.
 */
export async function pushOverHttp(
  scope: YjsDocScope,
  update: Uint8Array,
  generation: string,
  userId: string,
  { notice = true }: { notice?: boolean } = {},
): Promise<AppendResult> {
  const result = await asBackend(scope.tenantId, (tx) =>
    appendYjsUpdate({ var: { db: tx } }, { doc: scope, update, userId, generation, notify: false }),
  );
  if (notice && result.status === 'appended') {
    const { tenantId, entityType, entityId } = scope;
    await notifyYjsLog({ var: { db: backendDb } }, { notices: [{ tenantId, entityType, entityId, logIds: [result.id] }] });
  }
  return result;
}

/**
 * An outside write as the backend records it, in one transaction under the document's tenant: the entity row updated
 * when `updateEntity` (the row lock a seed's FOR SHARE meets), the document read FOR SHARE, the description diffed into
 * it and appended as a server-origin row, notified unless `notify` is false. Null when no document row exists.
 */
export function recordOutsideWrite(
  scope: YjsDocScope,
  description: string,
  { notify = true, updateEntity = false }: { notify?: boolean; updateEntity?: boolean } = {},
): Promise<AppendResult | null> {
  return asBackend(scope.tenantId, async (tx) => {
    if (updateEntity) {
      await tx.execute(
        sql`UPDATE ${sql.raw(`"${toTableName(scope.entityType)}"`)} SET "description" = ${description} WHERE "id" = ${scope.entityId}`,
      );
    }
    const ctx = { var: { db: tx } };
    const read = await findYjsDocument(ctx, { doc: scope });
    if (!read) return null;
    return appendYjsUpdate(ctx, { doc: scope, update: outsideUpdate(read, description), userId: null, generation: read.generation, notify });
  });
}

/** Blocks JSON with one paragraph per text, ids `b1`, `b2`…, as the editor stores a description. */
export const paragraphs = (...texts: string[]) =>
  JSON.stringify(
    texts.map((text, i) => ({
      id: `b${i + 1}`,
      type: 'paragraph',
      props: { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' },
      content: text ? [{ type: 'text', text, styles: {} }] : [],
      children: [],
    })),
  );
