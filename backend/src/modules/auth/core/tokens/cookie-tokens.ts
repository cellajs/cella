// review:unreviewed

import { AppError } from '#/core/app-error';
import type { DbContext, RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { deleteAuthCookie, getAuthCookie, setAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { findActiveSession } from '#/modules/auth/core/sessions/sessions-queries';
import { type IssueTokenOpts, issueToken } from '#/modules/auth/core/tokens/issue-tokens';
import { type AddressedTokenKind, type CookieTokenKind, tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
import { deleteTokenByCookie, findTokenByCookie, type TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { isExpiredDate } from '#/utils/is-expired-date';

// Standalone token queries run on the base pool outside route transactions.
const dbCtx = { var: { db: baseDb } };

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
  if (isExpiredDate(token.expiresAt)) throw new AppError(401, `${token.kind}_expired`, 'warn', { meta: { tokenId: token.id } });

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
