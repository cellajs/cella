import { randomInt } from 'node:crypto';
import type { Context } from 'hono';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext, Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb, type Tx } from '#/db/db';
import { deleteAuthCookie, getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { findSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { findLiveSession } from '#/modules/auth/core/sessions/sessions-queries';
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
  deleteHandoffToken,
  deleteReplacedTokens,
  deleteSessionCodeToken,
  deleteTokenByCookie,
  deleteUnredeemedLinkToken,
  findHandoffToken,
  findLinkToken,
  findTokenByCookie,
  findTokenBySingleUse,
  type HandoffSpend,
  insertHandoffToken,
  insertTokens,
  type TokenModel,
  updateTokenRedeemed,
  updateTokenSpent,
  updateTokenUser,
} from '#/modules/auth/core/tokens/tokens-queries';
import { findUserByEmail } from '#/modules/user/user-queries';
import { hashToken, newHashedToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { isoDateIn } from '#/utils/iso-date';
import { TimeSpan } from '#/utils/time-span';

/** Token reads and writes without a surrounding transaction run on the base pool, whatever the route's context holds. */
const dbCtx = { var: { db: baseDb } };

/** Draws as many digits as an authenticator code has: the client enters both kinds of code in the same input. */
const newHashedCode = () => {
  const raw = randomInt(0, 10 ** appConfig.totp.digits)
    .toString()
    .padStart(appConfig.totp.digits, '0');
  return { raw, hash: hashToken(raw) };
};

/** A new token's fields; issuing sets its secret and expiry, and its id when the caller gives none. */
export type NewToken = { kind: AddressedTokenKind; email: string } & Partial<
  Omit<InsertTokenModel, 'kind' | 'email' | 'tenantId' | 'secretHash' | 'singleUseToken' | 'expiresAt' | 'redeemedAt' | 'createdAt'>
>;

/**
 * Issues tokens; the database holds only the hash of each raw value.
 * @returns Per token, in the given order: the stored row and the raw value.
 */
export const issueTokens = async (ctx: DbContext, tokens: NewToken[]): Promise<{ token: TokenModel; rawToken: string }[]> => {
  if (!tokens.length) return [];

  await deleteReplacedTokens(ctx, { tokens });

  const issued = tokens.map((token) => ({
    token,
    id: token.id ?? generateId(),
    ...(tokenPolicies[token.kind].carrier === 'code' ? newHashedCode() : newHashedToken()),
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
};

/** Issues one token. */
export const issueToken = async (ctx: DbContext, token: NewToken) => {
  const [issued] = await issueTokens(ctx, [token]);
  return issued;
};

/** Issues a cookie-carried token; its raw value lives only in the cookie this response sets. */
export const issueCookieToken = async (ctx: Context<Env>, token: NewToken & { kind: CookieTokenKind }) => {
  const { token: record, rawToken } = await issueToken(dbCtx, token);
  setAuthCookie(ctx, token.kind, rawToken, tokenPolicies[token.kind].ttl);
  return record;
};

/** Names the expired token by id for an error page to offer a new link, and never by its raw value. */
const expired = (token: TokenModel) => new AppError(401, `${token.kind}_expired`, 'warn', { meta: { tokenId: token.id } });

/** A link redeemed elsewhere or spent logs at `info`: a second click on an email that did its job ends here. */
const opened = (kind: LinkTokenKind, token: TokenModel) => new AppError(401, `${kind}_opened`, 'info', { meta: { tokenId: token.id } });

/**
 * Refuses a link this browser does not hold when no browser may redeem it any more.
 * @throws AppError 401 `<kind>_expired` past `expiresAt`: its lifetime, or its single-use window once redeemed.
 * @throws AppError 401 `<kind>_opened` for a redeemed link inside its single-use window.
 */
export const requireRedeemable = (kind: LinkTokenKind, token: TokenModel) => {
  if (isExpiredDate(token.expiresAt)) throw expired(token);
  if (token.redeemedAt) throw opened(kind, token);
};

/**
 * Refuses a link of an account other than the signed-in one, except an invitation without `userId`.
 * Any signed-in account opens such an invitation; only an account holding its address accepts it.
 */
const requireSameAccount = async (ctx: Context<Env>, kind: LinkTokenKind, token: TokenModel) => {
  if (!token.userId && kind === 'invitation') return;

  const signedIn = await findSession(ctx);
  if (!signedIn) return;

  const { user } = signedIn;
  const holderId = token.userId ?? (await findUserByEmail(dbCtx, { email: token.email }))?.id;
  if (holderId !== user.id) throw new AppError(409, 'user_mismatch', 'warn');
};

/** Matches the cookie to this token's id: the kind's cookie may come from another link of the same kind. */
const redeemedByThisBrowser = async (ctx: Context<Env>, token: TokenModel) => {
  const cookie = getAuthCookie(ctx, token.kind);
  if (!cookie) return null;

  const held = await findTokenBySingleUse(dbCtx, { id: token.id, cookie });
  return held && !isExpiredDate(held.expiresAt) ? held : null;
};

/** Returns the user id for a link issued without an account; a throw rolls the redemption back. */
type ResolveLinkAccount = (tx: Tx, token: TokenModel) => Promise<string>;

interface RedeemTokenOpts {
  kind: LinkTokenKind;
  /** The raw value in the link's URL; the database holds only its hash. */
  rawToken: string;
  /** For a link issued without an account; runs only in the redemption that wins. */
  resolveAccount?: ResolveLinkAccount;
}

/** Refuses a link when redeeming it would; `redeemed` is true when this browser redeemed it before. */
const readLinkToken = async (ctx: Context<Env>, kind: LinkTokenKind, rawToken: string) => {
  const token = await findLinkToken(dbCtx, { kind, rawToken });
  if (!token) throw new AppError(401, `${kind}_not_found`, 'warn');

  await requireSameAccount(ctx, kind, token);

  if (token.redeemedAt) {
    const held = await redeemedByThisBrowser(ctx, token);
    if (held) return { token: held, redeemed: true };
  }

  requireRedeemable(kind, token);
  return { token, redeemed: false };
};

/**
 * Redeems a link token: after the first redemption, only the browser holding its single-use cookie opens the link.
 * @throws AppError 401 `<kind>_not_found`, 401 `<kind>_opened` or `<kind>_expired` ({@link requireRedeemable}), 409
 *   `user_mismatch` while signed in to another account, or what `resolveAccount` throws.
 */
export const redeemToken = async (ctx: Context<Env>, { kind, rawToken, resolveAccount }: RedeemTokenOpts): Promise<TokenModel> => {
  const { singleUseWindow } = tokenPolicies[kind];

  const { token, redeemed: redeemedBefore } = await readLinkToken(ctx, kind, rawToken);
  if (redeemedBefore) return token;

  const singleUse = newHashedToken();
  const redeem = (redeemCtx: DbContext) =>
    updateTokenRedeemed(redeemCtx, { id: token.id, singleUseToken: singleUse.hash, expiresAt: isoDateIn(singleUseWindow) });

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

  // Lost the race: the token is usable only in the browser that won it.
  const held = await redeemedByThisBrowser(ctx, token);
  if (!held) throw opened(kind, token);
  return held;
};

/** Spends a redeemed link: no browser holds it any more, the one that redeemed it included. */
export const spendRedeemedLink = (tokenId: string) => updateTokenSpent(dbCtx, { id: tokenId });

/**
 * Deletes the held link at sign-out: the next person at a shared computer can neither confirm nor reopen it.
 * The handler deletes the `<kind>-held` cookie once every write of the sign-out succeeded.
 */
export const dropHeldLink = async (ctx: Context<Env>, kind: LinkTokenKind) => {
  const rawToken = getAuthCookie(ctx, `${kind}-held`);
  if (rawToken) await deleteUnredeemedLinkToken(dbCtx, { kind, rawToken });
};

/** How long a link opened on a GET waits in its `<kind>-held` cookie for confirmation. */
export const heldLinkLifetime = new TimeSpan(10, 'm');

/**
 * Holds a link on a GET, which redeems nothing (RFC 9110 §9.2.1): an email scanner fetching the link leaves it unused.
 * @returns The token this browser redeemed before, or null once the link is held.
 * @throws What `redeemToken` throws, before anything is held.
 */
export const holdLinkToken = async (ctx: Context<Env>, kind: HeldLinkKind, rawToken: string): Promise<TokenModel | null> => {
  const { token, redeemed } = await readLinkToken(ctx, kind, rawToken);
  if (redeemed) return token;

  setAuthCookie(ctx, `${kind}-held`, rawToken, heldLinkLifetime);
  return null;
};

/**
 * Redeems the link this browser holds, on the POST from the app's page.
 * @throws AppError 401 `link_not_held` when this browser holds none (the hold lapsed while the page stayed open, or a
 *   sign-out cleared it), whatever state the link is in, else what `redeemToken` throws.
 */
export const redeemHeldLink = async (ctx: Context<Env>, kind: HeldLinkKind): Promise<TokenModel> => {
  const rawToken = getAuthCookie(ctx, `${kind}-held`);
  if (!rawToken) throw new AppError(401, 'link_not_held', 'info');

  const token = await redeemToken(ctx, { kind, rawToken });
  deleteAuthCookie(ctx, `${kind}-held`);
  return token;
};

/** Marks this browser as the asker of the magic link, in a Lax cookie (`cookie.ts`) the email's click carries. */
export const rememberMagicLinkRequest = (ctx: Context<Env>, tokenId: string) =>
  setAuthCookie(ctx, 'magic-requested', tokenId, tokenPolicies.magic.ttl);

/** Whether this browser asked for the magic link. */
export const isMagicLinkRequestedHere = (ctx: Context<Env>, tokenId: string) => getAuthCookie(ctx, 'magic-requested') === tokenId;

/** Drops this browser's magic-link marker. */
export const forgetMagicLinkRequest = (ctx: Context<Env>) => deleteAuthCookie(ctx, 'magic-requested');

const findCookieToken = async (ctx: Context<Env>, kind: AddressedTokenKind) => {
  const cookie = getAuthCookie(ctx, kind);
  return cookie ? findTokenByCookie(dbCtx, { kind, cookie }) : undefined;
};

/**
 * Reads the live token this browser's cookie of `kind` names, without spending it.
 * @throws AppError 401 `<kind>_not_found` without a cookie or for a value that names no row, 401 `<kind>_expired` once
 *   expired: one shape for a link and a cookie-carried kind alike.
 */
export const readCookieToken = async (ctx: Context<Env>, kind: AddressedTokenKind): Promise<TokenModel> => {
  const token = await findCookieToken(ctx, kind);
  if (!token) throw new AppError(401, `${kind}_not_found`, 'warn');
  if (isExpiredDate(token.expiresAt)) throw expired(token);

  return token;
};

/** The live token this browser's cookie of `kind` names, or null: for a flow that goes on without it. */
export const findLiveCookieToken = async (ctx: Context<Env>, kind: AddressedTokenKind): Promise<TokenModel | null> => {
  const token = await findCookieToken(ctx, kind);
  return token && !isExpiredDate(token.expiresAt) ? token : null;
};

interface IssueCodeTokenOpts {
  kind: CodeTokenKind;
  userId: string;
  email: string;
  /** The session that enters the code; the code serves no other session. */
  sessionId: string;
}

/**
 * Issues an emailed code for one session, replacing the session's earlier code of the kind.
 * @returns The stored row and the code, which exists only here and in the email.
 */
export const issueCodeToken = async ({ kind, userId, email, sessionId }: IssueCodeTokenOpts) => {
  const { token, rawToken } = await issueToken(dbCtx, { kind, userId, email, createdBy: userId, sessionId });
  return { token, code: rawToken };
};

interface SpendCodeTokenOpts {
  kind: CodeTokenKind;
  sessionId: string;
  code: string;
}

/**
 * Spends the session's emailed code of `kind` when `code` matches; the caller's rate limiter counts the misses.
 * @returns The spent token, or null for a wrong, expired or never issued code.
 */
export const spendCodeToken = async (opts: SpendCodeTokenOpts): Promise<TokenModel | null> => (await deleteSessionCodeToken(dbCtx, opts)) ?? null;

/** With `after-commit` the spend runs in `txCtx` and the handler deletes the cookie once the transaction commits. */
type SpendCookieTokenOpts = { deleteCookie: 'now' } | { deleteCookie: 'after-commit'; txCtx?: DbContext };

/**
 * Spends the token this browser's cookie of `kind` names, after the proof succeeded.
 * Of two concurrent spends exactly one gets the row; the flow goes on only with a returned row.
 * @returns The spent token, or null when there was nothing live to spend (no cookie, never issued, spent or expired,
 *   or its session has ended).
 */
export const spendCookieToken = async (
  ctx: Context<Env>,
  kind: AddressedTokenKind,
  opts: SpendCookieTokenOpts = { deleteCookie: 'now' },
): Promise<TokenModel | null> => {
  const spendCtx = opts.deleteCookie === 'after-commit' ? (opts.txCtx ?? dbCtx) : dbCtx;
  const cookie = getAuthCookie(ctx, kind);
  if (opts.deleteCookie === 'now') deleteAuthCookie(ctx, kind);
  if (!cookie) return null;

  const spent = await deleteTokenByCookie(spendCtx, { kind, cookie });
  if (!spent || isExpiredDate(spent.expiresAt)) return null;
  if (spent.sessionId && !(await findLiveSession(spendCtx, { id: spent.sessionId }))) return null;
  return spent;
};

/** What a handoff of each kind carries; `createdBy` is the user on whose word a spend acts. */
interface HandoffIssues {
  'lti-launch': { createdBy: string; sessionId: string; ltiResourceLinkId: string };
  'lti-handoff': { userId: string; connectionId: string; browserKeyHash: string };
  'lti-nonce': { connectionId: string };
  'lti-registration': { createdBy: string };
  'lti-tool-registration': { createdBy: string };
}

type IssueHandoffTokenOpts = { [K in HandoffTokenKind]: { kind: K; tenantId: string } & HandoffIssues[K] }[HandoffTokenKind];

/**
 * Issues a handoff token, replacing none: a tenant may hand links to several platforms at once.
 * @returns The row's id, its expiry and the raw value, which exists only here and in the URL handed over.
 */
export const issueHandoffToken = async (ctx: DbContext, opts: IssueHandoffTokenOpts) => {
  const { raw, hash } = newHashedToken();
  const expiresAt = isoDateIn(tokenPolicies[opts.kind].ttl);
  // The browser key's hash is stored in `singleUseToken`.
  const { browserKeyHash, ...columns }: IssueHandoffTokenOpts & { browserKeyHash?: string } = opts;
  const values = { ...columns, singleUseToken: browserKeyHash, secretHash: hash, expiresAt };
  const { id } = await insertHandoffToken(ctx, { values });
  return { id, rawToken: raw, expiresAt };
};

type HandoffTokenRef = { kind: HandoffTokenKind; rawToken: string };

const liveHandoff = <T extends { id: string; expiresAt: string }>(kind: HandoffTokenKind, found: T | undefined) => {
  if (!found) throw new AppError(401, `${kind}_not_found`, 'warn');
  if (isExpiredDate(found.expiresAt)) throw new AppError(401, `${kind}_expired`, 'warn', { meta: { tokenId: found.id } });
  return found;
};

/**
 * Reads the live handoff token a raw value names without spending it.
 * @throws AppError 401 `<kind>_not_found` for a value that names no row (never issued, or spent), 401 `<kind>_expired`.
 */
export const readHandoffToken = async ({ kind, rawToken }: HandoffTokenRef) => liveHandoff(kind, await findHandoffToken(dbCtx, { kind, rawToken }));

/**
 * Spends the handoff token and deletes a refused expired one too: of two concurrent requests, exactly one gets the row.
 * @throws AppError 401 `<kind>_not_found` for a value that names no row (never issued, spent, or tied to another
 *   session or browser), 401 `<kind>_expired`.
 */
export const spendHandoffToken = async (spend: HandoffSpend & { txCtx?: DbContext }) =>
  liveHandoff(spend.kind, await deleteHandoffToken(spend.txCtx ?? dbCtx, spend));
