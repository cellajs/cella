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

/** A token row of an addressed kind, without its secret hashes: they never leave this module. */
export interface TokenModel extends Omit<UnsafeTokenModel, 'secretHash' | 'singleUseToken' | 'email'> {
  email: string;
}

const tokenColumns = servedColumns(tokensTable);

/**
 * `issueTokens` gives every addressed kind an address.
 * @throws Error for a row without an address: a handoff token, which these queries never name.
 */
const addressed = <T extends { id: string; email: string | null }>(row: T) => {
  if (row.email === null) throw new Error(`Token ${row.id} holds no address`);
  return { ...row, email: row.email };
};

const invitationTokenWhere = (id: string) => and(eq(tokensTable.kind, 'invitation'), eq(tokensTable.id, id));

/** An invitation token by its id, never by its address: an address can hold newer tokens of other invitations. */
export const findInvitationToken = async (ctx: DbContext, { id }: { id: string }): Promise<TokenModel | undefined> => {
  const [token] = await ctx.var.db.select(tokenColumns).from(tokensTable).where(invitationTokenWhere(id));
  return token && addressed(token);
};

/**
 * Locks an invitation token until the transaction ends, so a concurrent resend waits for it.
 * @returns False when no such token exists, also once a delete committed.
 */
export const lockInvitationToken = async (ctx: DbContext, { id }: { id: string }) => {
  const rows = await ctx.var.db.select({ id: tokensTable.id }).from(tokensTable).where(invitationTokenWhere(id)).for('update');
  return rows.length > 0;
};

/**
 * A system invitation within its lifetime, by its issue: a redeem moves `expiresAt` to the end of the single-use window.
 * A membership invitation's tokens never count here: its row decides.
 */
const activeSystemInvitationWhere = () =>
  and(eq(tokensTable.kind, 'invitation'), isNull(tokensTable.invitationId), gt(tokensTable.createdAt, isoDateAgo(tokenPolicies.invitation.ttl)));

/** Whether an unexpired system invitation is addressed to `email`. */
export const hasActiveSystemInvitationToken = async (ctx: DbContext, { email }: { email: string }) => {
  const [activeToken] = await ctx.var.db
    .select({ id: tokensTable.id })
    .from(tokensTable)
    .where(and(eq(tokensTable.email, email), activeSystemInvitationWhere()))
    .limit(1);
  return !!activeToken;
};

/** How many distinct addresses hold an unexpired system invitation. */
export const countActiveSystemInvitations = async (ctx: DbContext) => {
  const [row] = await ctx.var.db
    .select({ count: countDistinct(tokensTable.email) })
    .from(tokensTable)
    .where(activeSystemInvitationWhere());
  return row.count;
};

/** The unredeemed system invitations (no membership row) addressed to any of `emails`, expired ones included. */
export const findSystemInvitationTokens = async (ctx: DbContext, { emails }: { emails: string[] }) =>
  ctx.var.db
    .select({ id: tokensTable.id, email: tokensTable.email, expiresAt: tokensTable.expiresAt })
    .from(tokensTable)
    .where(
      and(inArray(tokensTable.email, emails), eq(tokensTable.kind, 'invitation'), isNull(tokensTable.invitationId), isNull(tokensTable.redeemedAt)),
    );

/** An answered or collected invitation goes on in the app. Its emailed links have no further use. */
export const deleteInvitationTokens = async (ctx: DbContext, { invitationIds }: { invitationIds: string[] }) => {
  if (!invitationIds.length) return;
  await ctx.var.db.delete(tokensTable).where(inArray(tokensTable.invitationId, invitationIds));
};

/** An address an account holds needs no invitation to sign up: its system invitations end when it collects its invitations. */
export const deleteSystemInvitationTokens = async (ctx: DbContext, { email }: { email: string }) => {
  await ctx.var.db.delete(tokensTable).where(and(eq(tokensTable.email, email), eq(tokensTable.kind, 'invitation'), isNull(tokensTable.invitationId)));
};

/** A removed address signs nobody in: the sign-in links emailed there for the user end with it. */
export const deleteMagicTokensTo = async (ctx: DbContext, { userId, emails }: { userId: string; emails: string[] }) => {
  if (!emails.length) return;
  await ctx.var.db.delete(tokensTable).where(and(eq(tokensTable.kind, 'magic'), eq(tokensTable.userId, userId), inArray(tokensTable.email, emails)));
};

/** Gives a token issued without an account the account its sign-up created; undefined when it has one already. */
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

/** Per kind, the subject whose earlier tokens of that kind a new token deletes; undefined deletes nothing. */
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

/** Deletes the earlier tokens these new ones replace, so only the newest one for a subject works. */
export const deleteReplacedTokens = async (ctx: DbContext, { tokens }: { tokens: ReplacingToken[] }) => {
  const replaced = tokens.map(replacedWhere).filter((filter) => filter !== undefined);
  if (replaced.length) await ctx.var.db.delete(tokensTable).where(or(...replaced));
};

/** Stores new tokens; returns the stored rows without their secrets. */
export const insertTokens = async (ctx: DbContext, { values }: { values: InsertTokenModel[] }): Promise<TokenModel[]> =>
  (await ctx.var.db.insert(tokensTable).values(values).returning(tokenColumns)).map(addressed);

const linkTokenWhere = (kind: LinkTokenKind, rawToken: string) => and(eq(tokensTable.secretHash, hashToken(rawToken)), eq(tokensTable.kind, kind));

interface LinkTokenOpts {
  kind: LinkTokenKind;
  /** The raw value from the link. */
  rawToken: string;
}

/** The link token a raw value names, read without redeeming it; undefined when there is none. */
export const findLinkToken = async (ctx: DbContext, { kind, rawToken }: LinkTokenOpts): Promise<TokenModel | undefined> => {
  const [token] = await ctx.var.db.select(tokenColumns).from(tokensTable).where(linkTokenWhere(kind, rawToken)).limit(1);
  return token && addressed(token);
};

/** Deletes the unredeemed link a raw value names: neither its URL nor a confirmation page redeems it any more. */
export const deleteUnredeemedLinkToken = async (ctx: DbContext, { kind, rawToken }: LinkTokenOpts) => {
  await ctx.var.db.delete(tokensTable).where(and(linkTokenWhere(kind, rawToken), isNull(tokensTable.redeemedAt)));
};

interface UpdateTokenRedeemedOpts {
  id: string;
  /** The hash of the single-use value the redeeming browser gets in its cookie. */
  singleUseToken: string;
  /** End of the single-use window, an ISO timestamp. */
  expiresAt: string;
}

/** Redeems an unredeemed token: of two concurrent redemptions exactly one gets the row, the other gets undefined. */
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

/** Spends a redeemed token: no single-use cookie names it any more. */
export const updateTokenSpent = async (ctx: DbContext, { id }: { id: string }) => {
  await ctx.var.db.update(tokensTable).set({ singleUseToken: null }).where(eq(tokensTable.id, id));
};

/** A link's cookie holds its single-use value after redemption; a cookie-carried token's cookie holds the token. */
const tokenByCookieWhere = (kind: AddressedTokenKind, cookie: string) => {
  const hashedColumn = tokenPolicies[kind].carrier === 'link' ? tokensTable.singleUseToken : tokensTable.secretHash;
  return and(eq(tokensTable.kind, kind), eq(hashedColumn, hashToken(cookie)));
};

interface TokenByCookieOpts {
  kind: AddressedTokenKind;
  /** The value of the browser's cookie of `kind`. */
  cookie: string;
}

/** The token a browser's cookie of `kind` names, in any state; undefined when the cookie names no row. */
export const findTokenByCookie = async (ctx: DbContext, { kind, cookie }: TokenByCookieOpts): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db.select(tokenColumns).from(tokensTable).where(tokenByCookieWhere(kind, cookie)).limit(1);
  const token = rows.at(0);
  return token && addressed(token);
};

/** Deletes the token a browser's cookie of `kind` names; returns the deleted row, or undefined. */
export const deleteTokenByCookie = async (ctx: DbContext, { kind, cookie }: TokenByCookieOpts): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db.delete(tokensTable).where(tokenByCookieWhere(kind, cookie)).returning(tokenColumns);
  const spent = rows.at(0);
  return spent && addressed(spent);
};

export interface DeleteSessionCodeTokenOpts {
  kind: CodeTokenKind;
  sessionId: string;
  /** The code as the user entered it. */
  code: string;
}

/**
 * Deletes the session's unexpired code token of `kind` that `code` matches; undefined when none does.
 * A guess can match only this session's code, and a miss deletes nothing.
 */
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
  /** The value of the browser's single-use cookie. */
  cookie: string;
}

/** The token with this id when the cookie holds its single-use value; undefined otherwise. */
export const findTokenBySingleUse = async (ctx: DbContext, { id, cookie }: FindTokenBySingleUseOpts): Promise<TokenModel | undefined> => {
  const rows = await ctx.var.db
    .select(tokenColumns)
    .from(tokensTable)
    .where(and(eq(tokensTable.id, id), eq(tokensTable.singleUseToken, hashToken(cookie))))
    .limit(1);
  const token = rows.at(0);
  return token && addressed(token);
};

/** Stores a handoff token: it has no address and is never read back as a `TokenModel`. */
export const insertHandoffToken = async (
  ctx: DbContext,
  { values }: { values: Omit<InsertTokenModel, 'email'> & { kind: HandoffTokenKind; tenantId: string } },
) => {
  const [inserted] = await ctx.var.db.insert(tokensTable).values(values).returning({ id: tokensTable.id });
  return inserted;
};

/** A handoff row as its readers see it: no address. */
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

/**
 * `insertHandoffToken` gives every handoff row a tenant.
 * @throws Error for a row without a tenant.
 */
const handedOff = <T extends { id: string; tenantId: string | null }>(row: T) => {
  if (row.tenantId === null) throw new Error(`Token ${row.id} holds no tenant`);
  return { ...row, tenantId: row.tenantId };
};

/** A handoff row as {@link handedOff} answers it: the `handoffColumns`, its tenant set. */
export type HandoffToken = Omit<Pick<UnsafeTokenModel, keyof typeof handoffColumns>, 'tenantId'> & { tenantId: string };

export interface HandoffRef {
  kind: HandoffTokenKind;
  rawToken: string;
}

/** What a spend of each handoff kind matches besides its raw value; a new handoff kind names those fields here. */
interface HandoffMatches {
  'lti-launch': { id: string; sessionId: string };
  'lti-handoff': { browserKeyHash: string };
  'lti-nonce': { id: string };
  'lti-registration': { id: string };
  'lti-tool-registration': Record<never, never>;
}

/** A spend of one handoff kind, with every field that kind must match. */
export type HandoffSpend = { [K in HandoffTokenKind]: { kind: K; rawToken: string } & HandoffMatches[K] }[HandoffTokenKind];

const handoffTokenWhere = ({ kind, rawToken }: HandoffRef) => and(eq(tokensTable.secretHash, hashToken(rawToken)), eq(tokensTable.kind, kind));

/** The fields a spend must match as a condition; an `lti-tool-registration` matches by its raw value alone. */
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

/** Reads the handoff token a raw value names, expired or not, and leaves it in place; undefined when none matches. */
export const findHandoffToken = async (ctx: DbContext, opts: HandoffRef): Promise<HandoffToken | undefined> => {
  const rows = await ctx.var.db.select(handoffColumns).from(tokensTable).where(handoffTokenWhere(opts)).limit(1);
  const found = rows.at(0);
  return found && handedOff(found);
};

/** Deletes the handoff token a spend names, expired or not; of two concurrent requests, only one gets the row. */
export const deleteHandoffToken = async (ctx: DbContext, spend: HandoffSpend): Promise<HandoffToken | undefined> => {
  const rows = await ctx.var.db
    .delete(tokensTable)
    .where(and(handoffTokenWhere(spend), matchWhere(spend)))
    .returning(handoffColumns);
  const spent = rows.at(0);
  return spent && handedOff(spent);
};
