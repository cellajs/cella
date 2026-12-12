// review status:unreviewed

import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { type IdentityKind, type IdentityModel, type InsertIdentityModel, identitiesTable } from '#/modules/user/identities-db';
import { pick } from '#/utils/pick';

type IdentityKey = { provider: string; subject: string } & (
  | { /** A social provider by default. */ kind?: Exclude<IdentityKind, 'lti'>; tenantId?: never }
  | { kind: 'lti'; tenantId: string }
);

/** The rows of one identity key; an `lti` key reads its own tenant's rows alone. */
const identityKeyWhere = ({ provider, subject, kind = 'oauth', tenantId }: IdentityKey) =>
  and(
    eq(identitiesTable.kind, kind),
    eq(identitiesTable.provider, provider),
    eq(identitiesTable.subject, subject),
    kind === 'lti' ? eq(identitiesTable.tenantId, tenantId ?? '') : undefined,
  );

/** Locks an identity key, found or not, until the transaction ends: a second flow finds the identity the first made. */
export const lockIdentityKey = async (ctx: DbContext, { provider, subject, kind = 'oauth', tenantId }: IdentityKey) => {
  const key = ['identity', kind, ...(tenantId ? [tenantId] : []), provider, subject].join(':');
  await ctx.var.db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
};

/** The identity of an external account, by its key and never by its address. */
export const findIdentityBySubject = async (ctx: DbContext, key: IdentityKey) => {
  const rows = await ctx.var.db.select().from(identitiesTable).where(identityKeyWhere(key));
  return rows.at(0);
};

/** The identity with this id, of any kind; undefined when it is gone. */
export const findIdentityById = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select().from(identitiesTable).where(eq(identitiesTable.id, id)).limit(1);
  return rows.at(0);
};

/** How many external accounts, of any kind, link to the user. */
export const countUserIdentities = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db.$count(identitiesTable, eq(identitiesTable.userId, userId));

/** The user's verified OAuth identities. */
export const findVerifiedOAuthIdentities = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db
    .select({
      id: identitiesTable.id,
      provider: identitiesTable.provider,
      email: identitiesTable.email,
      createdAt: identitiesTable.createdAt,
      lastUsedAt: identitiesTable.lastSignInAt,
    })
    .from(identitiesTable)
    .where(and(eq(identitiesTable.userId, userId), eq(identitiesTable.kind, 'oauth'), isNotNull(identitiesTable.provenAt)));

/** The user's SSO identities that still name the connection they came through. */
export const findSsoIdentities = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db
    .select(pick(identitiesTable, ['id', 'connectionId', 'email', 'createdAt', 'lastSignInAt']))
    .from(identitiesTable)
    .where(and(eq(identitiesTable.userId, userId), eq(identitiesTable.kind, 'sso'), isNotNull(identitiesTable.connectionId)));

/** The kinds a person connects from the account page; an `lti` identity belongs to its platform's launches. */
const connectedKinds: IdentityKind[] = ['oauth', 'sso'];

/** Disconnects provider and institution accounts from the user, proven or not: the one with `id`, or every one. */
export const deleteConnectedIdentities = async (ctx: DbContext, { userId, id }: { userId: string; id?: string }) =>
  ctx.var.db
    .delete(identitiesTable)
    .where(and(eq(identitiesTable.userId, userId), inArray(identitiesTable.kind, connectedKinds), id ? eq(identitiesTable.id, id) : undefined))
    .returning(pick(identitiesTable, ['id', 'provider']));

interface InsertIdentityOpts {
  /** `provenAt` is set when an inbox proof in the same flow stands for the identity, or the provider's assertion is the proof. */
  values: Pick<IdentityModel, 'userId' | 'provider' | 'subject'> &
    Pick<InsertIdentityModel, 'kind' | 'tenantId' | 'connectionId' | 'data' | 'provenAt' | 'lastSignInAt'> & { email: string | null };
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
