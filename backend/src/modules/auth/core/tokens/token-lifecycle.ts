// review:unreviewed

import { randomInt } from 'node:crypto';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { AppError } from '#/core/app-error';
import type { DbContext, RequestContext } from '#/core/context';
import { baseDb, type Tx } from '#/db/db';
import { deleteAuthCookie, getAuthCookie, setAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { findSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { findActiveSession } from '#/modules/auth/core/sessions/sessions-queries';
import {
  type AddressedTokenKind,
  type CodeTokenKind,
  type CookieTokenKind,
  type HandoffTokenKind,
  type HeldLinkKind,
  type LinkTokenKind,
  tokenPolicies,
} from '#/modules/auth/core/tokens/token-policies';
import type { InsertTokenModel } from '#/modules/auth/core/tokens/tokens-db';
import {
  type DeleteHandoffTokenOpts,
  type DeleteSessionCodeTokenOpts,
  deleteHandoffToken,
  deleteReplacedTokens,
  deleteSessionCodeToken,
  deleteTokenByCookie,
  deleteUnredeemedLinkToken,
  type FindHandoffTokenOpts,
  findHandoffToken,
  findLinkToken,
  findTokenByCookie,
  findTokenBySingleUse,
  insertHandoffToken,
  insertTokens,
  type TokenModel,
  updateTokenRedeemed,
  updateTokenSpent,
  updateTokenUser,
} from '#/modules/auth/core/tokens/tokens-queries';
import { findUserByEmail } from '#/modules/user/user-queries';
import { generateHashedToken, hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { isoDateIn } from '#/utils/iso-date';
import { TimeSpan } from '#/utils/time-span';

// Standalone token queries run on the base pool outside route transactions.
const dbCtx = { var: { db: baseDb } };

/** Input for issuing a new addressed token; id, secret hash, and expiry are populated on insert. */
export interface IssueTokenOpts
  extends Partial<
    Omit<InsertTokenModel, 'kind' | 'email' | 'organizationId' | 'secretHash' | 'singleUseToken' | 'expiresAt' | 'redeemedAt' | 'createdAt'>
  > {
  kind: AddressedTokenKind;
  email: string;
}

/** Issues a single addressed token. */
export async function issueToken(ctx: DbContext, token: IssueTokenOpts) {
  const [issued] = await issueTokens(ctx, [token]);
  return issued;
}

/** Issues addressed tokens, storing only hashes and returning `{ token, rawToken }` in input order. */
export async function issueTokens(ctx: DbContext, tokens: IssueTokenOpts[]): Promise<{ token: TokenModel; rawToken: string }[]> {
  if (!tokens.length) return [];

  await deleteReplacedTokens(ctx, { tokens });

  const issued = tokens.map((token) => ({
    token,
    id: token.id ?? generateId(),
    ...(tokenPolicies[token.kind].carrier === 'code' ? generateHashedCode() : generateHashedToken()),
  }));
  const rows = await insertTokens(ctx, {
    values: issued.map(
      ({ token, id, hash }): InsertTokenModel => ({
        ...token,
        id,
        secretHash: hash,
        expiresAt: isoDateIn(tokenPolicies[token.kind].ttl),
      }),
    ),
  });

  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return issued.map(({ id, raw }) => {
    const token = rowsById.get(id);
    if (!token) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'token_not_stored' } });
    return { token, rawToken: raw };
  });
}

/** Generates a numeric code matching `appConfig.totp.digits` length and its hash. */
function generateHashedCode() {
  const raw = randomInt(0, 10 ** appConfig.totp.digits)
    .toString()
    .padStart(appConfig.totp.digits, '0');
  return { raw, hash: hashToken(raw) };
}

/** Resolves or creates the user id for a userless link token inside the redemption transaction. */
type ResolveLinkAccount = (tx: Tx, token: TokenModel) => Promise<string>;

interface RedeemTokenOpts {
  kind: LinkTokenKind;
  /** Raw token from the URL (stored hashed). */
  rawToken: string;
  /** Runs only for the winning redemption of a userless link token. */
  resolveAccount?: ResolveLinkAccount;
}

// Log already-redeemed or spent link clicks at info level.
const openedError = (kind: LinkTokenKind, token: TokenModel) => new AppError(401, `${kind}_opened`, 'info', { meta: { tokenId: token.id } });

/**
 * Redeems a link token and binds it to the redeeming browser via a single-use cookie.
 * @throws AppError 401 (`<kind>_not_found`, `<kind>_opened`, `<kind>_expired`), 409 `user_mismatch`, or `resolveAccount` errors.
 */
export async function redeemToken(ctx: RequestContext, { kind, rawToken, resolveAccount }: RedeemTokenOpts): Promise<TokenModel> {
  const { singleUseWindow } = tokenPolicies[kind];

  const { token, redeemed: redeemedBefore } = await requireLinkToken(ctx, kind, rawToken);
  if (redeemedBefore) return token;

  const singleUse = generateHashedToken();
  const redeem = (redeemCtx: DbContext) =>
    updateTokenRedeemed(redeemCtx, { id: token.id, singleUseTokenHash: singleUse.hash, expiresAt: isoDateIn(singleUseWindow) });

  const redeemed =
    token.userId || !resolveAccount
      ? await redeem(dbCtx)
      : await baseDb.transaction(async (tx) => {
          const txCtx = { var: { db: tx } };
          const won = await redeem(txCtx);
          if (!won) return won;
          const userId = await resolveAccount(tx, won);
          return updateTokenUser(txCtx, { id: won.id, userId });
        });

  if (redeemed) {
    setAuthCookie(ctx, kind, singleUse.raw, singleUseWindow);
    return redeemed;
  }

  // Concurrent redemption won the update; allow only the winning browser.
  const redeemedHere = await findTokenRedeemedHere(ctx, token);
  if (!redeemedHere) throw openedError(kind, token);
  return redeemedHere;
}

/** Validates a link token and reports whether this browser already redeemed it. */
async function requireLinkToken(ctx: RequestContext, kind: LinkTokenKind, rawToken: string) {
  const token = await findLinkToken(dbCtx, { kind, rawToken });
  if (!token) throw new AppError(401, `${kind}_not_found`, 'warn');

  await requireSameAccount(ctx, kind, token);

  if (token.redeemedAt) {
    const redeemedHere = await findTokenRedeemedHere(ctx, token);
    if (redeemedHere) return { token: redeemedHere, redeemed: true };
  }

  requireRedeemable(kind, token);
  return { token, redeemed: false };
}

/** Rejects link tokens belonging to a different signed-in account, except userless invitations. */
async function requireSameAccount(ctx: RequestContext, kind: LinkTokenKind, token: TokenModel) {
  if (!token.userId && kind === 'invitation') return;

  const signedIn = await findSession(ctx);
  if (!signedIn) return;

  const { user } = signedIn;
  const holderId = token.userId ?? (await findUserByEmail(dbCtx, { email: token.email }))?.id;
  if (holderId !== user.id) throw new AppError(409, 'user_mismatch', 'warn');
}

/** Returns the active token if this browser's cookie matches `token.id`. */
async function findTokenRedeemedHere(ctx: RequestContext, token: TokenModel) {
  const cookie = getAuthCookie(ctx, token.kind);
  if (!cookie) return null;

  const redeemed = await findTokenBySingleUse(dbCtx, { id: token.id, cookie });
  return redeemed && !isExpiredDate(redeemed.expiresAt) ? redeemed : null;
}

// Include only tokenId (never the raw token) for resend prompts on error pages.
const expiredError = (token: TokenModel) => new AppError(401, `${token.kind}_expired`, 'warn', { meta: { tokenId: token.id } });

/**
 * Rejects a link token that is expired or already redeemed by another browser.
 * @throws AppError 401 `<kind>_expired` or `<kind>_opened`.
 */
export function requireRedeemable(kind: LinkTokenKind, token: TokenModel) {
  if (isExpiredDate(token.expiresAt)) throw expiredError(token);
  if (token.redeemedAt) throw openedError(kind, token);
}

/** Invalidates a redeemed link token across all browsers. */
export const spendRedeemedLink = (tokenId: string) => updateTokenSpent(dbCtx, { id: tokenId });

/** Lifetime of a `<kind>-held` cookie awaiting POST confirmation after a GET. */
export const heldLinkLifetime = new TimeSpan(10, 'm');

/**
 * Stores an unredeemed link token in a held cookie on GET (RFC 9110 §9.2.1) to protect against email link scanners.
 * @returns Existing token if already redeemed by this browser, or null once held.
 */
export async function holdLinkToken(ctx: RequestContext, kind: HeldLinkKind, rawToken: string): Promise<TokenModel | null> {
  const { token, redeemed } = await requireLinkToken(ctx, kind, rawToken);
  if (redeemed) return token;

  setAuthCookie(ctx, `${kind}-held`, rawToken, heldLinkLifetime);
  return null;
}

/**
 * Redeems the link token held in this browser's `<kind>-held` cookie on POST confirmation.
 * @throws AppError 401 `link_not_held` if no held cookie exists, or any `redeemToken` error.
 */
export async function redeemHeldLink(ctx: RequestContext, kind: HeldLinkKind): Promise<TokenModel> {
  const rawToken = getAuthCookie(ctx, `${kind}-held`);
  if (!rawToken) throw new AppError(401, 'link_not_held', 'info');

  const token = await redeemToken(ctx, { kind, rawToken });
  deleteAuthCookie(ctx, `${kind}-held`);
  return token;
}

/** Deletes an unredeemed held link token at sign-out; the caller clears the held cookie after sign-out writes succeed. */
export async function deleteHeldLink(ctx: RequestContext, kind: LinkTokenKind) {
  const rawToken = getAuthCookie(ctx, `${kind}-held`);
  if (rawToken) await deleteUnredeemedLinkToken(dbCtx, { kind, rawToken });
}

/** Marks this browser as the requester of a magic link via a SameSite=Lax cookie. */
export const rememberMagicLinkRequest = (ctx: RequestContext, tokenId: string) =>
  setAuthCookie(ctx, 'magic-requested', tokenId, tokenPolicies.magic.ttl);

/** Returns whether this browser requested the given magic link token. */
export const isMagicLinkRequestedHere = (ctx: RequestContext, tokenId: string) => getAuthCookie(ctx, 'magic-requested') === tokenId;

/** Clears the magic-link requester cookie. */
export const forgetMagicLinkRequest = (ctx: RequestContext) => deleteAuthCookie(ctx, 'magic-requested');

/** Issues a cookie-carried token and writes its raw value to the response cookie. */
export async function issueCookieToken(ctx: RequestContext, token: IssueTokenOpts & { kind: CookieTokenKind }) {
  const { token: record, rawToken } = await issueToken(dbCtx, token);
  setAuthCookie(ctx, token.kind, rawToken, tokenPolicies[token.kind].ttl);
  return record;
}

/**
 * Returns the active token referenced by this browser's `kind` cookie without consuming it.
 * @throws AppError 401 `<kind>_not_found` or `<kind>_expired`.
 */
export async function requireCookieToken(ctx: RequestContext, kind: AddressedTokenKind): Promise<TokenModel> {
  const token = await findCookieToken(ctx, kind);
  if (!token) throw new AppError(401, `${kind}_not_found`, 'warn');
  if (isExpiredDate(token.expiresAt)) throw expiredError(token);

  return token;
}

async function findCookieToken(ctx: RequestContext, kind: AddressedTokenKind) {
  const cookie = getAuthCookie(ctx, kind);
  return cookie ? findTokenByCookie(dbCtx, { kind, cookie }) : undefined;
}

/** Returns the active token referenced by this browser's `kind` cookie, or null if absent or expired. */
export async function findActiveCookieToken(ctx: RequestContext, kind: AddressedTokenKind): Promise<TokenModel | null> {
  const token = await findCookieToken(ctx, kind);
  return token && !isExpiredDate(token.expiresAt) ? token : null;
}

/** Cookie deletion mode; `by-caller` defers cookie clearing until the caller's transaction commits. */
type SpendCookieTokenOpts = { deleteCookie: 'now' } | { deleteCookie: 'by-caller'; txCtx?: DbContext };

/**
 * Atomically consumes the token referenced by this browser's `kind` cookie; only one concurrent caller succeeds.
 * @returns The consumed token, or null if missing, expired, already consumed, or tied to an ended session.
 */
export async function spendCookieToken(
  ctx: RequestContext,
  kind: AddressedTokenKind,
  opts: SpendCookieTokenOpts = { deleteCookie: 'now' },
): Promise<TokenModel | null> {
  const spendCtx = opts.deleteCookie === 'by-caller' ? (opts.txCtx ?? dbCtx) : dbCtx;
  const cookie = getAuthCookie(ctx, kind);
  if (opts.deleteCookie === 'now') deleteAuthCookie(ctx, kind);
  if (!cookie) return null;

  const spent = await deleteTokenByCookie(spendCtx, { kind, cookie });
  if (!spent || isExpiredDate(spent.expiresAt)) return null;
  if (spent.sessionId && !(await findActiveSession(spendCtx, { id: spent.sessionId }))) return null;
  return spent;
}

interface IssueCodeTokenOpts {
  kind: CodeTokenKind;
  userId: string;
  email: string;
  /** Session bound to this verification code. */
  sessionId: string;
}

/** Issues a session-bound emailed code, replacing any earlier code of the same kind for that session. */
export async function issueCodeToken({ kind, userId, email, sessionId }: IssueCodeTokenOpts) {
  const { token, rawToken } = await issueToken(dbCtx, { kind, userId, email, createdBy: userId, sessionId });
  return { token, code: rawToken };
}

/** Consumes a matching, unexpired session code token, or returns null on mismatch or expiry. */
export const spendCodeToken = async (opts: DeleteSessionCodeTokenOpts): Promise<TokenModel | null> =>
  (await deleteSessionCodeToken(dbCtx, opts)) ?? null;

/** Kind-specific payload columns stored on handoff tokens. */
interface HandoffIssues {
  'lti-launch': { createdBy: string; sessionId: string; ltiResourceLinkId: string };
  'lti-handoff': { userId: string; connectionId: string; browserKeyHash: string };
  'lti-nonce': { connectionId: string };
  'lti-registration': { createdBy: string };
  'lti-tool-registration': { createdBy: string };
}

type IssueHandoffTokenOpts = { [K in HandoffTokenKind]: { kind: K; organizationId: string } & HandoffIssues[K] }[HandoffTokenKind];

/** Issues a handoff token without replacing existing ones, returning `{ id, rawToken, expiresAt }`. */
export async function issueHandoffToken(ctx: DbContext, opts: IssueHandoffTokenOpts) {
  const { raw, hash } = generateHashedToken();
  const expiresAt = isoDateIn(tokenPolicies[opts.kind].ttl);
  // The browser key's hash is stored in `singleUseToken`.
  const { browserKeyHash, ...columns }: IssueHandoffTokenOpts & { browserKeyHash?: string } = opts;
  const values = { ...columns, singleUseToken: browserKeyHash, secretHash: hash, expiresAt };
  const { id } = await insertHandoffToken(ctx, { values });
  return { id, rawToken: raw, expiresAt };
}

/**
 * Returns an active handoff token by raw value without consuming it.
 * @throws AppError 401 `<kind>_not_found` or `<kind>_expired`.
 */
export const requireHandoffToken = async ({ kind, rawToken }: FindHandoffTokenOpts) =>
  requireActiveHandoff(kind, await findHandoffToken(dbCtx, { kind, rawToken }));

function requireActiveHandoff<T extends { id: string; expiresAt: string }>(kind: HandoffTokenKind, found: T | undefined) {
  if (!found) throw new AppError(401, `${kind}_not_found`, 'warn');
  if (isExpiredDate(found.expiresAt)) throw new AppError(401, `${kind}_expired`, 'warn', { meta: { tokenId: found.id } });
  return found;
}

/**
 * Atomically consumes a handoff token (deleting expired rows on match); only one concurrent request succeeds.
 * @throws AppError 401 `<kind>_not_found` or `<kind>_expired`.
 */
export const spendHandoffToken = async (ctx: DbContext, spend: DeleteHandoffTokenOpts) =>
  requireActiveHandoff(spend.kind, await deleteHandoffToken(ctx, spend));
