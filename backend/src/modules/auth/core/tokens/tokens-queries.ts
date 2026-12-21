// review:unreviewed

import { and, countDistinct, eq, gt, inArray, isNull, or, type SQL } from 'drizzle-orm';
import { unhandled } from 'shared/utils/unhandled';
import type { DbContext } from '#/core/context';
import { servedColumns } from '#/db/utils/served-columns';
import {
  type AddressedTokenKind,
  type CodeTokenKind,
  type HandoffTokenKind,
  type LinkTokenKind,
  tokenPolicies,
} from '#/modules/auth/core/tokens/token-policies';
import { type InsertTokenModel, tokensTable, type UnsafeTokenModel } from '#/modules/auth/core/tokens/tokens-db';
import { hashToken } from '#/utils/hash-token';
import { getIsoDate, isoDateAgo } from '#/utils/iso-date';

/** Addressed token row with secret hashes omitted. */
export interface TokenModel extends Omit<UnsafeTokenModel, 'secretHash' | 'singleUseToken' | 'email'> {
  email: string;
}

const tokenColumns = servedColumns(tokensTable);

/** Narrows an addressed token row's `email` to non-null; throws if a handoff token is misrouted here. */
const addressed = <T extends { id: string; email: string | null }>(row: T) => {
  if (row.email === null) throw new Error(`Token ${row.id} holds no address`);
  return { ...row, email: row.email };
};

const invitationTokenWhere = (id: string) => and(eq(tokensTable.kind, 'invitation'), eq(tokensTable.id, id));

/** Finds an invitation token by id. */
export const findInvitationToken = async (ctx: DbContext, { id }: { id: string }): Promise<TokenModel | undefined> => {
  const [token] = await ctx.var.db.select(tokenColumns).from(tokensTable).where(invitationTokenWhere(id));
  return token && addressed(token);
};

/** Locks an invitation token row for the transaction to serialize concurrent resends; returns false if absent. */
export const lockInvitationToken = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select({ id: tokensTable.id }).from(tokensTable).where(invitationTokenWhere(id)).for('update');
  return rows.length > 0;
};

/** Filter for unexpired system invitation tokens based on `createdAt` (redemption shortens `expiresAt`). */
const activeSystemInvitationWhere = () =>
  and(eq(tokensTable.kind, 'invitation'), isNull(tokensTable.invitationId), gt(tokensTable.createdAt, isoDateAgo(tokenPolicies.invitation.ttl)));

/** Returns whether `email` has an unexpired system invitation token. */
export const hasActiveSystemInvitationToken = async (ctx: DbContext, { email }: { email: string }) => {
  const [activeToken] = await ctx.var.db
    .select({ id: tokensTable.id })
    .from(tokensTable)
    .where(and(eq(tokensTable.email, email), activeSystemInvitationWhere()))
    .limit(1);
  return !!activeToken;
};

/** Counts distinct emails with an unexpired system invitation token. */
export const countActiveSystemInvitations = async (ctx: DbContext) => {
  const [row] = await ctx.var.db
    .select({ count: countDistinct(tokensTable.email) })
    .from(tokensTable)
    .where(activeSystemInvitationWhere());
  return row.count;
};

/** Finds unredeemed system invitation tokens (including expired) for `emails`. */
export const findSystemInvitationTokens = async (ctx: DbContext, { emails }: { emails: string[] }) =>
  ctx.var.db
    .select({ id: tokensTable.id, email: tokensTable.email, expiresAt: tokensTable.expiresAt })
    .from(tokensTable)
    .where(
      and(inArray(tokensTable.email, emails), eq(tokensTable.kind, 'invitation'), isNull(tokensTable.invitationId), isNull(tokensTable.redeemedAt)),
    );

/** Deletes all tokens associated with `invitationIds`. */
export const deleteInvitationTokens = async (ctx: DbContext, { invitationIds }: { invitationIds: string[] }) => {
  if (!invitationIds.length) return;
  await ctx.var.db.delete(tokensTable).where(inArray(tokensTable.invitationId, invitationIds));
};

/** Deletes system invitation tokens for `email`. */
export const deleteSystemInvitationTokens = async (ctx: DbContext, { email }: { email: string }) => {
  await ctx.var.db.delete(tokensTable).where(and(eq(tokensTable.email, email), eq(tokensTable.kind, 'invitation'), isNull(tokensTable.invitationId)));
};

/** Deletes magic-link tokens for `userId` sent to `emails`. */
export const deleteMagicTokensTo = async (ctx: DbContext, { userId, emails }: { userId: string; emails: string[] }) => {
  if (!emails.length) return;
  await ctx.var.db.delete(tokensTable).where(and(eq(tokensTable.kind, 'magic'), eq(tokensTable.userId, userId), inArray(tokensTable.email, emails)));
};

/** Attaches `userId` to a userless token; returns undefined if already assigned. */
export const updateTokenUser = async (ctx: DbContext, { id, userId }: { id: string; userId: string }): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db
    .update(tokensTable)
    .set({ userId })
    .where(and(eq(tokensTable.id, id), isNull(tokensTable.userId)))
    .returning(tokenColumns);
  const updated = rows.at(0);
  return updated && addressed(updated);
};

interface ReplacingToken extends Partial<Pick<InsertTokenModel, 'userId' | 'invitationId' | 'sessionId'>> {
  kind: AddressedTokenKind;
  email: string;
}

/** Maps each token kind to the filter for earlier tokens replaced on issuance; undefined replaces none. */
const replacedTokensWhere = {
  magic: (token) =>
    token.userId ? or(eq(tokensTable.email, token.email), eq(tokensTable.userId, token.userId)) : eq(tokensTable.email, token.email),
  invitation: (token) =>
    token.invitationId ? eq(tokensTable.invitationId, token.invitationId) : and(eq(tokensTable.email, token.email), isNull(tokensTable.invitationId)),
  'sso-add-identity': (token) => (token.userId ? eq(tokensTable.userId, token.userId) : undefined),
  'step-up': (token) => (token.sessionId ? eq(tokensTable.sessionId, token.sessionId) : undefined),
  // Every sign-in holds its own MFA challenge.
  'mfa-challenge': () => undefined,
} satisfies Record<AddressedTokenKind, (token: ReplacingToken) => SQL | undefined>;

const replacedWhere = (token: ReplacingToken): SQL | undefined => {
  const subject = replacedTokensWhere[token.kind](token);
  return subject && and(eq(tokensTable.kind, token.kind), subject);
};

/** Deletes earlier tokens superseded by `tokens` according to `replacedTokensWhere`. */
export const deleteReplacedTokens = async (ctx: DbContext, { tokens }: { tokens: ReplacingToken[] }) => {
  const replaced = tokens.map(replacedWhere).filter((filter) => filter !== undefined);
  if (replaced.length) await ctx.var.db.delete(tokensTable).where(or(...replaced));
};

/** Inserts tokens and returns the created rows without secret hashes. */
export const insertTokens = async (ctx: DbContext, { values }: { values: InsertTokenModel[] }): Promise<TokenModel[]> =>
  (await ctx.var.db.insert(tokensTable).values(values).returning(tokenColumns)).map(addressed);

const linkTokenWhere = (kind: LinkTokenKind, rawToken: string) => and(eq(tokensTable.secretHash, hashToken(rawToken)), eq(tokensTable.kind, kind));

interface LinkTokenOpts {
  kind: LinkTokenKind;
  rawToken: string;
}

/** Finds a link token by kind and raw token without redeeming it. */
export const findLinkToken = async (ctx: DbContext, { kind, rawToken }: LinkTokenOpts): Promise<TokenModel | undefined> => {
  const [token] = await ctx.var.db.select(tokenColumns).from(tokensTable).where(linkTokenWhere(kind, rawToken)).limit(1);
  return token && addressed(token);
};

/** Deletes an unredeemed link token matching kind and raw token. */
export const deleteUnredeemedLinkToken = async (ctx: DbContext, { kind, rawToken }: LinkTokenOpts) => {
  await ctx.var.db.delete(tokensTable).where(and(linkTokenWhere(kind, rawToken), isNull(tokensTable.redeemedAt)));
};

interface UpdateTokenRedeemedOpts {
  id: string;
  /** Hash of the single-use browser cookie token. */
  singleUseToken: string;
  /** ISO timestamp when the single-use cookie expires. */
  expiresAt: string;
}

/** Atomically marks an unredeemed token as redeemed; returns undefined if already redeemed. */
export const updateTokenRedeemed = async (
  ctx: DbContext,
  { id, singleUseToken, expiresAt }: UpdateTokenRedeemedOpts,
): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db
    .update(tokensTable)
    .set({ singleUseToken, redeemedAt: getIsoDate(), expiresAt })
    .where(and(eq(tokensTable.id, id), isNull(tokensTable.redeemedAt)))
    .returning(tokenColumns);
  const redeemed = rows.at(0);
  return redeemed && addressed(redeemed);
};

/** Clears `singleUseToken` on a redeemed token to invalidate its cookie. */
export const updateTokenSpent = async (ctx: DbContext, { id }: { id: string }) => {
  await ctx.var.db.update(tokensTable).set({ singleUseToken: null }).where(eq(tokensTable.id, id));
};

/** Matches a token by its cookie hash (`singleUseToken` for links, `secretHash` for cookie-carried kinds). */
const tokenByCookieWhere = (kind: AddressedTokenKind, cookie: string) => {
  const hashedColumn = tokenPolicies[kind].carrier === 'link' ? tokensTable.singleUseToken : tokensTable.secretHash;
  return and(eq(tokensTable.kind, kind), eq(hashedColumn, hashToken(cookie)));
};

interface TokenByCookieOpts {
  kind: AddressedTokenKind;
  cookie: string;
}

/** Finds a token in any state matching kind and cookie value. */
export const findTokenByCookie = async (ctx: DbContext, { kind, cookie }: TokenByCookieOpts): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db.select(tokenColumns).from(tokensTable).where(tokenByCookieWhere(kind, cookie)).limit(1);
  const token = rows.at(0);
  return token && addressed(token);
};

/** Deletes and returns the token matching kind and cookie value, or undefined. */
export const deleteTokenByCookie = async (ctx: DbContext, { kind, cookie }: TokenByCookieOpts): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db.delete(tokensTable).where(tokenByCookieWhere(kind, cookie)).returning(tokenColumns);
  const spent = rows.at(0);
  return spent && addressed(spent);
};

export interface DeleteSessionCodeTokenOpts {
  kind: CodeTokenKind;
  sessionId: string;
  code: string;
}

/** Atomically deletes and returns a matching unexpired session code token, or undefined on miss. */
export const deleteSessionCodeToken = async (
  ctx: DbContext,
  { kind, sessionId, code }: DeleteSessionCodeTokenOpts,
): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db
    .delete(tokensTable)
    .where(
      and(
        eq(tokensTable.kind, kind),
        eq(tokensTable.sessionId, sessionId),
        eq(tokensTable.secretHash, hashToken(code)),
        gt(tokensTable.expiresAt, getIsoDate()),
      ),
    )
    .returning(tokenColumns);
  const spent = rows.at(0);
  return spent && addressed(spent);
};

interface FindTokenBySingleUseOpts {
  id: string;
  cookie: string;
}

/** Finds a token by id and matching single-use cookie hash. */
export const findTokenBySingleUse = async (ctx: DbContext, { id, cookie }: FindTokenBySingleUseOpts): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db
    .select(tokenColumns)
    .from(tokensTable)
    .where(and(eq(tokensTable.id, id), eq(tokensTable.singleUseToken, hashToken(cookie))))
    .limit(1);
  const token = rows.at(0);
  return token && addressed(token);
};

/** Inserts an unaddressed handoff token and returns its id. */
export const insertHandoffToken = async (
  ctx: DbContext,
  { values }: { values: Omit<InsertTokenModel, 'email'> & { kind: HandoffTokenKind; tenantId: string } },
) => {
  const [inserted] = await ctx.var.db.insert(tokensTable).values(values).returning({ id: tokensTable.id });
  return inserted;
};

const handoffColumns = {
  id: tokensTable.id,
  kind: tokensTable.kind,
  tenantId: tokensTable.tenantId,
  createdBy: tokensTable.createdBy,
  userId: tokensTable.userId,
  ltiResourceLinkId: tokensTable.ltiResourceLinkId,
  connectionId: tokensTable.connectionId,
  expiresAt: tokensTable.expiresAt,
};

/** Narrows a handoff row's `tenantId` to non-null; throws if missing. */
const handedOff = <T extends { id: string; tenantId: string | null }>(row: T) => {
  if (row.tenantId === null) throw new Error(`Token ${row.id} holds no tenant`);
  return { ...row, tenantId: row.tenantId };
};

/** Handoff token row with non-null `tenantId` and no secret hashes. */
export type HandoffToken = Omit<Pick<UnsafeTokenModel, keyof typeof handoffColumns>, 'tenantId'> & { tenantId: string };

export interface HandoffRef {
  kind: HandoffTokenKind;
  rawToken: string;
}

/** Extra match fields required when consuming each handoff token kind. */
interface HandoffMatches {
  'lti-launch': { id: string; sessionId: string };
  'lti-handoff': { browserKeyHash: string };
  'lti-nonce': { id: string };
  'lti-registration': { id: string };
  'lti-tool-registration': Record<never, never>;
}

/** Discriminated input for consuming a handoff token with its required match fields. */
export type HandoffSpend = { [K in HandoffTokenKind]: { kind: K; rawToken: string } & HandoffMatches[K] }[HandoffTokenKind];

const handoffTokenWhere = ({ kind, rawToken }: HandoffRef) => and(eq(tokensTable.secretHash, hashToken(rawToken)), eq(tokensTable.kind, kind));

/** Builds kind-specific SQL conditions for consuming a handoff token. */
const matchWhere = (spend: HandoffSpend): SQL | undefined => {
  switch (spend.kind) {
    case 'lti-launch':
      return and(eq(tokensTable.id, spend.id), eq(tokensTable.sessionId, spend.sessionId));
    case 'lti-handoff':
      return eq(tokensTable.singleUseToken, spend.browserKeyHash);
    case 'lti-nonce':
    case 'lti-registration':
      return eq(tokensTable.id, spend.id);
    case 'lti-tool-registration':
      return undefined;
    default:
      return unhandled(spend);
  }
};

/** Finds a handoff token (expired or active) by kind and raw value without deleting it. */
export const findHandoffToken = async (ctx: DbContext, opts: HandoffRef): Promise<HandoffToken | undefined> => {
  const rows = await ctx.var.db.select(handoffColumns).from(tokensTable).where(handoffTokenWhere(opts)).limit(1);
  const found = rows.at(0);
  return found && handedOff(found);
};

/** Atomically deletes and returns a matching handoff token (expired or active); only one concurrent caller succeeds. */
export const deleteHandoffToken = async (ctx: DbContext, spend: HandoffSpend): Promise<HandoffToken | undefined> => {
  const rows = await ctx.var.db
    .delete(tokensTable)
    .where(and(handoffTokenWhere(spend), matchWhere(spend)))
    .returning(handoffColumns);
  const spent = rows.at(0);
  return spent && handedOff(spent);
};
