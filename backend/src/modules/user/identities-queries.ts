// review:unreviewed

import { and, eq, isNotNull } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { takeAdvisoryLock } from '#/db/utils/advisory-lock';
import { type IdentityModel, type InsertIdentityModel, identitiesTable } from '#/modules/user/identities-db';
import { pick } from '#/utils/pick';

type IdentityKey = Pick<IdentityModel, 'provider' | 'subject'> & ({ kind: 'sso'; organizationId?: never } | { kind: 'lti'; organizationId: string });

/** The rows of one identity key; an `lti` key reads its own organization's rows alone. */
const identityKeyWhere = (key: IdentityKey) =>
  and(
    eq(identitiesTable.kind, key.kind),
    eq(identitiesTable.provider, key.provider),
    eq(identitiesTable.subject, key.subject),
    key.kind === 'lti' ? eq(identitiesTable.organizationId, key.organizationId) : undefined,
  );

/** Locks an identity key, found or not, until the transaction ends: a second flow finds the identity the first made. */
export const lockIdentityKey = async (ctx: DbContext, { provider, subject, kind, organizationId }: IdentityKey) => {
  const key = ['identity', kind, ...(organizationId ? [organizationId] : []), provider, subject].join(':');
  await takeAdvisoryLock(ctx, key);
};

/** The identity of an external account, by its key and never by its address. */
export const findIdentityBySubject = async (ctx: DbContext, key: IdentityKey) => {
  const rows = await ctx.var.db.select().from(identitiesTable).where(identityKeyWhere(key));
  return rows.at(0);
};

/** How many external accounts, of any kind, link to the user. */
export const countUserIdentities = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db.$count(identitiesTable, eq(identitiesTable.userId, userId));

/** The user's SSO identities that still name the connection they came through. */
export const findSsoIdentities = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db
    .select(pick(identitiesTable, ['id', 'connectionId', 'email', 'createdAt', 'lastSignInAt']))
    .from(identitiesTable)
    .where(and(eq(identitiesTable.userId, userId), eq(identitiesTable.kind, 'sso'), isNotNull(identitiesTable.connectionId)));

/** Removes institution identities from the user: the one with `id`, or every one. An `lti` identity stays: it belongs to its platform's launches. */
export const deleteSsoIdentities = async (ctx: DbContext, { userId, id }: { userId: string; id?: string }) =>
  ctx.var.db
    .delete(identitiesTable)
    .where(and(eq(identitiesTable.userId, userId), eq(identitiesTable.kind, 'sso'), id ? eq(identitiesTable.id, id) : undefined))
    .returning(pick(identitiesTable, ['id', 'provider', 'connectionId']));

/** Deletes the SSO identities that came through a connection; an `lti` identity stays, as its platform may register again. */
export const deleteConnectionIdentities = async (ctx: DbContext, { connectionId }: { connectionId: string }) => {
  await ctx.var.db.delete(identitiesTable).where(and(eq(identitiesTable.connectionId, connectionId), eq(identitiesTable.kind, 'sso')));
};

interface InsertIdentityOpts {
  /** `provenAt` is set when an inbox proof in the same flow stands for the identity, or the federation's assertion is the proof. */
  values: Pick<IdentityModel, 'userId' | 'provider' | 'subject'> &
    Pick<InsertIdentityModel, 'kind' | 'organizationId' | 'connectionId' | 'data' | 'provenAt' | 'lastSignInAt'> & { email: string | null };
}

/** Links an external account to a user. */
export const insertIdentity = async (ctx: DbContext, { values }: InsertIdentityOpts): Promise<IdentityModel> => {
  const [identity] = await ctx.var.db.insert(identitiesTable).values(values).returning();
  return identity;
};

interface UpdateIdentityOpts {
  id: string;
  userId?: string;
  values: Partial<Pick<InsertIdentityModel, 'email' | 'provenAt' | 'lastSignInAt' | 'data' | 'connectionId'>>;
}

/** Writes `values` onto the identity; with `userId`, only when the identity belongs to that user. */
export const updateIdentity = async (ctx: DbContext, { id, userId, values }: UpdateIdentityOpts) => {
  await ctx.var.db
    .update(identitiesTable)
    .set(values)
    .where(and(eq(identitiesTable.id, id), userId ? eq(identitiesTable.userId, userId) : undefined));
};
