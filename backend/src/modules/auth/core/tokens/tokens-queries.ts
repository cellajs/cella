// review:unreviewed

import { and, eq, gt, inArray, isNull, or, type SQL } from 'drizzle-orm';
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
import { getIsoDate } from '#/utils/iso-date';

/** Addressed token row with secret hashes omitted. */
export interface TokenModel extends Omit<UnsafeTokenModel, 'secretHash' | 'singleUseToken' | 'email'> {
  email: string;
}

const tokenColumns = servedColumns(tokensTable);

const invitationTokenWhere = (id: string) => and(eq(tokensTable.kind, 'invitation'), eq(tokensTable.id, id));

/** Inserts tokens and returns the created rows without secret hashes. */
export const insertTokens = async (ctx: DbContext, { values }: { values: InsertTokenModel[] }): Promise<TokenModel[]> =>
  (await ctx.var.db.insert(tokensTable).values(values).returning(tokenColumns)).map(requireTokenAddress);

/** Narrows an addressed token row's `email` to non-null; throws if a handoff token is misrouted here. */
function requireTokenAddress<T extends { id: string; email: string | null }>(row: T) {
  if (row.email === null) throw new Error(`Token ${row.id} holds no address`);
  return { ...row, email: row.email };
}

interface ReplacingToken extends Partial<Pick<InsertTokenModel, 'userId' | 'invitationId' | 'sessionId'>> {
  kind: AddressedTokenKind;
  email: string;
}

/** Deletes earlier tokens superseded by `tokens` according to `replacedTokensWhere`. */
export async function deleteReplacedTokens(ctx: DbContext, { tokens }: { tokens: ReplacingToken[] }) {
  const replaced = tokens.map(replacedWhere).filter((filter) => filter !== undefined);
  if (replaced.length) await ctx.var.db.delete(tokensTable).where(or(...replaced));
}

/** Maps each token kind to the filter for earlier tokens replaced on issuance; undefined replaces none. */
const replacedTokensWhere = {
  magic: (token) =>
    token.userId ? or(eq(tokensTable.email, token.email), eq(tokensTable.userId, token.userId)) : eq(tokensTable.email, token.email),
  invitation: (token) => (token.invitationId ? eq(tokensTable.invitationId, token.invitationId) : undefined),
  'sso-add-identity': (token) => (token.userId ? eq(tokensTable.userId, token.userId) : undefined),
  'step-up': (token) => (token.sessionId ? eq(tokensTable.sessionId, token.sessionId) : undefined),
  // Every sign-in holds its own MFA challenge.
  'mfa-challenge': () => undefined,
} satisfies Record<AddressedTokenKind, (token: ReplacingToken) => SQL | undefined>;

function replacedWhere(token: ReplacingToken): SQL | undefined {
  const subject = replacedTokensWhere[token.kind](token);
  return subject && and(eq(tokensTable.kind, token.kind), subject);
}

/** Finds an invitation token by id. */
export async function findInvitationToken(ctx: DbContext, { id }: { id: string }): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db.select(tokenColumns).from(tokensTable).where(invitationTokenWhere(id));
  const token = rows.at(0);
  return token && requireTokenAddress(token);
}

/** Deletes all tokens associated with `invitationIds`. */
export async function deleteInvitationTokens(ctx: DbContext, { invitationIds }: { invitationIds: string[] }) {
  if (!invitationIds.length) return;
  await ctx.var.db.delete(tokensTable).where(inArray(tokensTable.invitationId, invitationIds));
}

/** Deletes magic-link tokens for `userId` sent to `emails`. */
export async function deleteMagicTokensTo(ctx: DbContext, { userId, emails }: { userId: string; emails: string[] }) {
  if (!emails.length) return;
  await ctx.var.db.delete(tokensTable).where(and(eq(tokensTable.kind, 'magic'), eq(tokensTable.userId, userId), inArray(tokensTable.email, emails)));
}

/** Attaches `userId` to a userless token; returns undefined if already assigned. */
export async function updateTokenUser(ctx: DbContext, { id, userId }: { id: string; userId: string }): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db
    .update(tokensTable)
    .set({ userId })
    .where(and(eq(tokensTable.id, id), isNull(tokensTable.userId)))
    .returning(tokenColumns);
  const updated = rows.at(0);
  return updated && requireTokenAddress(updated);
}

interface LinkTokenOpts {
  kind: LinkTokenKind;
  rawToken: string;
}

const linkTokenWhere = (kind: LinkTokenKind, rawToken: string) => and(eq(tokensTable.secretHash, hashToken(rawToken)), eq(tokensTable.kind, kind));

/** Finds a link token by kind and raw token without redeeming it. */
export async function findLinkToken(ctx: DbContext, { kind, rawToken }: LinkTokenOpts): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db.select(tokenColumns).from(tokensTable).where(linkTokenWhere(kind, rawToken)).limit(1);
  const token = rows.at(0);
  return token && requireTokenAddress(token);
}

interface UpdateTokenRedeemedOpts {
  id: string;
  /** Hash of the single-use browser cookie token. */
  singleUseTokenHash: string;
  /** ISO timestamp when the single-use cookie expires. */
  expiresAt: string;
}

/** Atomically marks an unredeemed token as redeemed; returns undefined if already redeemed. */
export async function updateTokenRedeemed(
  ctx: DbContext,
  { id, singleUseTokenHash, expiresAt }: UpdateTokenRedeemedOpts,
): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db
    .update(tokensTable)
    .set({ singleUseToken: singleUseTokenHash, redeemedAt: getIsoDate(), expiresAt })
    .where(and(eq(tokensTable.id, id), isNull(tokensTable.redeemedAt)))
    .returning(tokenColumns);
  const redeemed = rows.at(0);
  return redeemed && requireTokenAddress(redeemed);
}

interface FindTokenBySingleUseOpts {
  id: string;
  cookie: string;
}

/** Finds a token by id and matching single-use cookie hash. */
export async function findTokenBySingleUse(ctx: DbContext, { id, cookie }: FindTokenBySingleUseOpts): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db
    .select(tokenColumns)
    .from(tokensTable)
    .where(and(eq(tokensTable.id, id), eq(tokensTable.singleUseToken, hashToken(cookie))))
    .limit(1);
  const token = rows.at(0);
  return token && requireTokenAddress(token);
}

/** Clears `singleUseToken` on a redeemed token to invalidate its cookie. */
export async function updateTokenSpent(ctx: DbContext, { id }: { id: string }) {
  await ctx.var.db.update(tokensTable).set({ singleUseToken: null }).where(eq(tokensTable.id, id));
}

/** Deletes an unredeemed link token matching kind and raw token. */
export async function deleteUnredeemedLinkToken(ctx: DbContext, { kind, rawToken }: LinkTokenOpts) {
  await ctx.var.db.delete(tokensTable).where(and(linkTokenWhere(kind, rawToken), isNull(tokensTable.redeemedAt)));
}

interface TokenByCookieOpts {
  kind: AddressedTokenKind;
  cookie: string;
}

/** Finds a token in any state matching kind and cookie value. */
export async function findTokenByCookie(ctx: DbContext, { kind, cookie }: TokenByCookieOpts): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db.select(tokenColumns).from(tokensTable).where(tokenByCookieWhere(kind, cookie)).limit(1);
  const token = rows.at(0);
  return token && requireTokenAddress(token);
}

/** Matches a token by its cookie hash (`singleUseToken` for links, `secretHash` for cookie-carried kinds). */
function tokenByCookieWhere(kind: AddressedTokenKind, cookie: string) {
  const hashedColumn = tokenPolicies[kind].carrier === 'link' ? tokensTable.singleUseToken : tokensTable.secretHash;
  return and(eq(tokensTable.kind, kind), eq(hashedColumn, hashToken(cookie)));
}

/** Deletes and returns the token matching kind and cookie value, or undefined. */
export async function deleteTokenByCookie(ctx: DbContext, { kind, cookie }: TokenByCookieOpts): Promise<TokenModel | undefined> {
  const rows = await ctx.var.db.delete(tokensTable).where(tokenByCookieWhere(kind, cookie)).returning(tokenColumns);
  const spent = rows.at(0);
  return spent && requireTokenAddress(spent);
}

export interface DeleteSessionCodeTokenOpts {
  kind: CodeTokenKind;
  sessionId: string;
  code: string;
}

/** Atomically deletes and returns a matching unexpired session code token, or undefined on miss. */
export async function deleteSessionCodeToken(ctx: DbContext, { kind, sessionId, code }: DeleteSessionCodeTokenOpts): Promise<TokenModel | undefined> {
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
  return spent && requireTokenAddress(spent);
}

/** Inserts an unaddressed handoff token and returns its id. */
export async function insertHandoffToken(
  ctx: DbContext,
  { values }: { values: Omit<InsertTokenModel, 'email'> & { kind: HandoffTokenKind; organizationId: string } },
) {
  const [inserted] = await ctx.var.db.insert(tokensTable).values(values).returning({ id: tokensTable.id });
  return inserted;
}

export interface FindHandoffTokenOpts {
  kind: HandoffTokenKind;
  rawToken: string;
}

const handoffColumns = {
  id: tokensTable.id,
  kind: tokensTable.kind,
  organizationId: tokensTable.organizationId,
  createdBy: tokensTable.createdBy,
  userId: tokensTable.userId,
  ltiResourceLinkId: tokensTable.ltiResourceLinkId,
  connectionId: tokensTable.connectionId,
  expiresAt: tokensTable.expiresAt,
};

/** Handoff token row with non-null `organizationId` and no secret hashes. */
export type HandoffTokenModel = Omit<Pick<UnsafeTokenModel, keyof typeof handoffColumns>, 'organizationId'> & { organizationId: string };

const handoffTokenWhere = ({ kind, rawToken }: FindHandoffTokenOpts) =>
  and(eq(tokensTable.secretHash, hashToken(rawToken)), eq(tokensTable.kind, kind));

/** Finds a handoff token (expired or active) by kind and raw value without deleting it. */
export async function findHandoffToken(ctx: DbContext, opts: FindHandoffTokenOpts): Promise<HandoffTokenModel | undefined> {
  const rows = await ctx.var.db.select(handoffColumns).from(tokensTable).where(handoffTokenWhere(opts)).limit(1);
  const found = rows.at(0);
  return found && requireTokenOrganization(found);
}

/** Narrows a handoff row's `organizationId` to non-null; throws if missing. */
function requireTokenOrganization<T extends { id: string; organizationId: string | null }>(row: T) {
  if (row.organizationId === null) throw new Error(`Token ${row.id} holds no organization`);
  return { ...row, organizationId: row.organizationId };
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
export type DeleteHandoffTokenOpts = { [K in HandoffTokenKind]: { kind: K; rawToken: string } & HandoffMatches[K] }[HandoffTokenKind];

/** Atomically deletes and returns a matching handoff token (expired or active); only one concurrent caller succeeds. */
export async function deleteHandoffToken(ctx: DbContext, spend: DeleteHandoffTokenOpts): Promise<HandoffTokenModel | undefined> {
  const rows = await ctx.var.db
    .delete(tokensTable)
    .where(and(handoffTokenWhere(spend), matchWhere(spend)))
    .returning(handoffColumns);
  const spent = rows.at(0);
  return spent && requireTokenOrganization(spent);
}

/** Builds kind-specific SQL conditions for consuming a handoff token. */
function matchWhere(spend: DeleteHandoffTokenOpts): SQL | undefined {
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
}
