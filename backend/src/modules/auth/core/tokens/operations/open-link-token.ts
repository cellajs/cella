// review status:unreviewed

import { appConfig } from 'shared';
import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { findSession } from '#/modules/auth/core/sessions/operations/resolve-session';
import { holdLinkToken, redeemHeldLink } from '#/modules/auth/core/tokens/token-lifecycle';
import type { HeldLinkKind, LinkTokenKind } from '#/modules/auth/core/tokens/token-policies';
import type { TokenModel } from '#/modules/auth/core/tokens/tokens-queries';
import { log } from '#/utils/logger';

type LinkOpener = (ctx: RequestContext, rawToken: string) => Promise<Response>;

/** Where a redeemed held link sends the browser. */
type RedeemedLinkTarget = (token: TokenModel) => Promise<string>;

/** A sign-in flow registers its link kinds when its handlers load: the tokens module imports no flow. */
const linkOpeners = new Map<LinkTokenKind, LinkOpener>();
const redeemedLinkTargets = new Map<HeldLinkKind, RedeemedLinkTarget>();

const unregistered = (kind: string) => new AppError(500, 'server_error', 'error', { meta: { kind } });

/** Registers what opening a link of `kind` does; a kind registers once. */
export const registerLinkOpener = (kind: LinkTokenKind, opener: LinkOpener): void => {
  if (linkOpeners.has(kind)) throw new Error(`[auth] the link kind ${kind} has an opener already`);
  linkOpeners.set(kind, opener);
};

/** Registers a link of `kind` that is held for its confirm page and, once redeemed, sends the browser to `target`. */
export const registerHeldLink = (kind: HeldLinkKind, target: RedeemedLinkTarget): void => {
  redeemedLinkTargets.set(kind, target);
  registerLinkOpener(kind, (ctx, rawToken) => holdLink(ctx, kind, rawToken, target));
};

/** The link kinds an opener is registered for. */
export const registeredLinkKinds = (): LinkTokenKind[] => [...linkOpeners.keys()];

/** The link of an accepted invitation is gone: a signed-in member who opens the email again goes to the app. */
const appOnceAccepted = async (ctx: RequestContext, err: unknown): Promise<string> => {
  if (err instanceof AppError && err.type === 'invitation_not_found' && (await findSession(ctx))) {
    return `${appConfig.frontendUrl}${appConfig.defaultRedirectPath}`;
  }
  throw err;
};

/** Holds a link for its confirm page; a link this browser redeemed before goes on to its target. */
const holdLink = async (ctx: RequestContext, kind: HeldLinkKind, rawToken: string, redeemedTarget: RedeemedLinkTarget) => {
  const target = await holdLinkToken(ctx, kind, rawToken)
    .then((redeemed) => (redeemed ? redeemedTarget(redeemed) : `${appConfig.frontendUrl}/auth/confirm-link/${kind}`))
    .catch((err) => appOnceAccepted(ctx, err));
  return ctx.redirect(target, 302);
};

// A redeemed invitation link opens the sign-in page on its confirm step.
registerHeldLink('invitation', async (token) => {
  log.info('Token redeemed, redirecting with single use token in cookie', { tokenId: token.id, userId: token.userId });
  return `${appConfig.frontendUrl}/auth/authenticate?tokenId=${token.id}`;
});

/** Opens an emailed link of `kind` from the raw value in its URL. */
export const openLinkToken = (ctx: RequestContext, kind: LinkTokenKind, rawToken: string) => {
  const opener = linkOpeners.get(kind);
  if (!opener) throw unregistered(kind);
  return opener(ctx, rawToken);
};

/**
 * Redeems the invitation or verification link this browser holds, on the POST from its confirm page.
 * @returns The URL the page navigates to: under `form-action 'self'` a form post's redirect cannot reach a provider.
 */
export const confirmHeldLink = async (ctx: RequestContext, kind: HeldLinkKind): Promise<string> => {
  const target = redeemedLinkTargets.get(kind);
  if (!target) throw unregistered(kind);
  try {
    return await target(await redeemHeldLink(ctx, kind));
  } catch (err) {
    return appOnceAccepted(ctx, err);
  }
};
