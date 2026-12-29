// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext, RequestContext } from '#/core/context';
import { baseDb, type Tx } from '#/db/db';
import { deleteAuthCookie, getAuthCookie, setAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { findSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { type HeldLinkKind, type LinkTokenKind, tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
import {
  deleteUnredeemedLinkToken,
  findLinkToken,
  findTokenBySingleUse,
  type TokenModel,
  updateTokenRedeemed,
  updateTokenSpent,
  updateTokenUser,
} from '#/modules/auth/core/tokens/tokens-queries';
import { findUserByEmail } from '#/modules/user/user-queries';
import { generateHashedToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { isoDateIn } from '#/utils/iso-date';
import { TimeSpan } from '#/utils/time-span';

// Standalone token queries run on the base pool outside route transactions.
const dbCtx = { var: { db: baseDb } };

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

/**
 * Rejects a link token that is expired or already redeemed by another browser.
 * @throws AppError 401 `<kind>_expired` or `<kind>_opened`.
 */
export function requireRedeemable(kind: LinkTokenKind, token: TokenModel) {
  // Only the token id, never the raw token: the error page offers a new link by it.
  if (isExpiredDate(token.expiresAt)) throw new AppError(401, `${token.kind}_expired`, 'warn', { meta: { tokenId: token.id } });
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
