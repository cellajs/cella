// review:unreviewed

import { randomUUID } from 'node:crypto';
import { getTableName, sql } from 'drizzle-orm';
import type pg from 'pg';
import { type ChannelEntityType, entityIdColumnName, hierarchy, type YjsDocKey } from 'shared';
import { memberRoleIn } from 'shared/testing/member-policy';
import { testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import type { TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { createPgConnection, type Tx, transactionOpenedWith } from '#/db/create-pg-connection';
import { tenantTransactionOpening } from '#/db/tenant-transaction-opening';
import { descriptionToUpdate } from '#/modules/yjs/helpers/description-update';
import type { YjsDocumentRead } from '#/modules/yjs/helpers/yjs-log';
import { mergeLog, mergeState } from '#/modules/yjs/helpers/yjs-state';
import { type AppendResult, type AppendYjsUpdateOpts, appendYjsUpdate } from '#/modules/yjs/operations/append-yjs-update';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { findYjsDocument } from '#/modules/yjs/yjs-queries';
import { getEntityTable } from '#/tables';
import { findDocument } from '../../data/storage';

// Seeds rows as the superuser, past RLS; the code under test connects as `yjs_role`.

// The API's writes run on its own login, `runtime_role`, beside the relay's pool.
const backendDb = createPgConnection(testRuntimeDatabaseUrl, { name: 'yjs-test-backend', max: 2 });

/** Runs `fn` in a tenant transaction as the API opens one, on `runtime_role`. */
export function asBackend<T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transactionOpenedWith(backendDb, tenantTransactionOpening(organizationId, false), fn);
}

function quoteIdent(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export async function seedEntityHierarchy(client: pg.Client, plan: TestEntityHierarchyPlan, createdBy: string, slugPrefix: string) {
  for (const row of plan.seedChannelRows) {
    // Every ancestor id column is NOT NULL on nested channel tables, so seed all of them, not only the parent.
    const columns = ['id', 'entity_type', 'name', 'slug', 'created_by', ...row.ancestorColumns.map((column) => column.columnName)];
    const values = [
      row.id,
      row.channelType,
      `Authz ${row.channelType}`,
      `${slugPrefix}-${row.channelType}-${row.id.slice(0, 8)}`,
      createdBy,
      ...row.ancestorColumns.map((column) => column.id),
    ];
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

    await client.query(
      `INSERT INTO ${quoteIdent(getTableName(getEntityTable(row.channelType)))} (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders}) ON CONFLICT (id) DO NOTHING`,
      values,
    );
  }
}

async function cleanupEntityHierarchy(client: pg.Client, plans: TestEntityHierarchyPlan[]) {
  for (const row of plans.flatMap((plan) => plan.seedChannelRows).reverse()) {
    await client.query(`DELETE FROM ${quoteIdent(getTableName(getEntityTable(row.channelType)))} WHERE id = $1`, [row.id]);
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

/** A tenant and its organization, which share one id. */
export async function seedOrg(client: pg.Client, orgId: string, slug: string) {
  await client.query('INSERT INTO tenants (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [orgId]);
  await client.query('INSERT INTO organizations (id, slug, name, short_name) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING', [
    orgId,
    slug,
    `Authz ${slug}`,
    slug.slice(0, 4),
  ]);
}

export async function seedMembership(
  client: pg.Client,
  orgId: string,
  userId: string,
  role: string = hierarchy.getMostPrivilegedRole('organization'),
) {
  await client.query(
    `INSERT INTO memberships (id, channel_type, channel_id, organization_id, user_id, role, created_by, display_order)
     VALUES ($1, 'organization', $2, $2, $3, $4, $3, 1)
     ON CONFLICT (organization_id, user_id, channel_id) DO NOTHING`,
    [randomUUID(), orgId, userId, role],
  );
}

/** A role of the channel's own type: the least organization role need not be one. */
const joinRole = (plan: TestEntityHierarchyPlan, channelType: ChannelEntityType) => {
  const role = memberRoleIn(channelType, plan.entityType);
  if (!role) throw new Error(`No ${channelType} role reads the channel and creates ${plan.entityType} where it may home`);
  return role;
};

/** Makes `userId` a member of each seeded channel, a plain member's only path to rows below the organization. */
export async function joinAttachmentHome(client: pg.Client, orgId: string, plan: TestEntityHierarchyPlan, userId: string) {
  for (const row of plan.seedChannelRows) {
    const fields = new Map<string, unknown>([
      ['id', randomUUID()],
      ['channel_type', row.channelType],
      ['channel_id', row.id],
      ['organization_id', orgId],
      ['user_id', userId],
      ['role', joinRole(plan, row.channelType)],
      ['created_by', userId],
      ['display_order', 1],
    ]);
    for (const column of row.ancestorColumns) fields.set(column.columnName, column.id);
    fields.set(entityIdColumnName(row.channelType), row.id);
    const placeholders = [...fields.keys()].map((_, i) => `$${i + 1}`).join(', ');
    await client.query(
      `INSERT INTO memberships (${[...fields.keys()].map(quoteIdent).join(', ')}) VALUES (${placeholders}) ON CONFLICT (organization_id, user_id, channel_id) DO NOTHING`,
      [...fields.values()],
    );
  }
}

export async function seedAttachment(client: pg.Client, id: string, plan: TestEntityHierarchyPlan, createdBy: string) {
  const columns = [
    'id',
    'created_by',
    ...plan.sqlChannelColumns.map(({ columnName }) => columnName),
    'bucket_name',
    'filename',
    'content_type',
    'size',
    'keys',
    'stx',
    'published_at',
  ];
  const values = [
    id,
    createdBy,
    ...plan.sqlChannelColumns.map(({ id: channelId }) => channelId),
    'authz-bucket',
    'authz.pdf',
    'application/pdf',
    '1024',
    JSON.stringify({ original: `authz/${id}.pdf` }),
    JSON.stringify({ fieldTimestamps: {} }),
    new Date().toISOString(),
  ];
  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

  await client.query(`INSERT INTO attachments (${columns.map(quoteIdent).join(', ')}) VALUES (${placeholders}) ON CONFLICT (id) DO NOTHING`, values);
}

/**
 * Deletes what the seed helpers and the relay wrote in `organizationIds`, with their tenants, and the seeded users.
 * One transaction: the deferred organization-keeps-an-admin check runs at commit, once the organizations are gone.
 */
export async function cleanupSeed(
  client: pg.Client,
  { organizationIds, userIds = [], plans = [] }: { organizationIds: string[]; userIds?: string[]; plans?: TestEntityHierarchyPlan[] },
) {
  await client.query('BEGIN');
  for (const table of ['yjs_updates', 'yjs_documents', 'attachments', 'memberships']) {
    await client.query(`DELETE FROM ${table} WHERE organization_id = ANY($1::uuid[])`, [organizationIds]);
  }
  await cleanupEntityHierarchy(client, plans);
  await client.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [organizationIds]);
  await client.query('COMMIT');
  await client.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [organizationIds]);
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

/** Inserts a document row holding `state`, as a document seed would, and returns its seed id. */
export async function insertDocument(client: pg.Client, doc: YjsDocKey, state: Uint8Array): Promise<string> {
  const { rows } = await client.query<{ seed_id: string }>(
    `INSERT INTO yjs_documents (entity_type, entity_id, organization_id, state)
     VALUES ($1, $2, $3, $4) RETURNING seed_id`,
    [doc.entityType, doc.entityId, doc.organizationId, Buffer.from(state)],
  );
  return rows[0].seed_id;
}

/** The update an outside write of `description` makes to a document as `read` holds it: what the backend appends. */
export function outsideUpdate(read: YjsDocumentRead, description: string): Uint8Array {
  const update = descriptionToUpdate(mergeLog(read.base, read.rows).state, description);
  if (!update) throw new Error('The description changes nothing');
  return update;
}

/** Appends a row with no sender, notified in its own transaction when `notify` is true. */
async function appendInTransaction(tx: Tx, { doc, update, seedId }: Omit<AppendYjsUpdateOpts, 'userId'>, notify: boolean) {
  const ctx = { var: { db: tx } };
  const result = await appendYjsUpdate(ctx, { doc, update, userId: null, seedId });
  if (notify && result.status === 'appended') {
    await notifyYjsLog(ctx, { notices: [{ ...doc, logIds: [result.id] }] });
  }
  return result;
}

/** Appends an outside write's update as the backend does: a row with no sender, notified unless `notify` is false. */
export function appendOutsideWrite(doc: YjsDocKey, update: Uint8Array, seedId: string, notify = true): Promise<AppendResult> {
  return asBackend(doc.organizationId, (tx) => appendInTransaction(tx, { doc, update, seedId }, notify));
}

/** A push over HTTP like the API's: appended under its sender, announced after the commit unless `notice` is false. */
export async function pushOverHttp(
  doc: YjsDocKey,
  update: Uint8Array,
  seedId: string,
  userId: string,
  { notice = true }: { notice?: boolean } = {},
): Promise<AppendResult> {
  const result = await asBackend(doc.organizationId, (tx) => appendYjsUpdate({ var: { db: tx } }, { doc, update, userId, seedId }));
  if (notice && result.status === 'appended') {
    await notifyYjsLog({ var: { db: backendDb } }, { notices: [{ ...doc, logIds: [result.id] }] });
  }
  return result;
}

/**
 * Records an outside write like the backend does; `updateEntity` takes the row lock a seed's FOR SHARE read meets.
 * @returns null when no document row exists.
 */
export function recordOutsideWrite(
  doc: YjsDocKey,
  description: string,
  { notify = true, updateEntity = false }: { notify?: boolean; updateEntity?: boolean } = {},
): Promise<AppendResult | null> {
  return asBackend(doc.organizationId, async (tx) => {
    if (updateEntity) {
      await tx.execute(sql`UPDATE ${getEntityTable(doc.entityType)} SET "description" = ${description} WHERE "id" = ${doc.entityId}`);
    }
    const read = await findYjsDocument({ var: { db: tx } }, { doc });
    if (!read) return null;
    return appendInTransaction(tx, { doc, update: outsideUpdate(read, description), seedId: read.seedId }, notify);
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
