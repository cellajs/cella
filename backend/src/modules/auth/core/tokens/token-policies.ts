// review:unreviewed

import { appConfig } from 'shared';
import { TimeSpan } from '#/utils/time-span';

/** Every token kind; `tokenPolicies` holds the rules of each. */
export const tokenKinds = [
  'invitation',
  'magic',
  'mfa-challenge',
  'sso-add-identity',
  'step-up',
  'lti-registration',
  'lti-tool-registration',
  'lti-launch',
  'lti-nonce',
  'lti-handoff',
] as const;

export type TokenKind = (typeof tokenKinds)[number];

type SameSite = 'lax' | 'strict';

/** The lifecycle rules of one token kind, by how its raw value travels (`carrier`). */
export type TokenPolicy =
  | {
      carrier: 'link';
      /** Lifetime from issue until the link is redeemed. */
      ttl: TimeSpan;
      /** How long a redeemed link stays usable through its single-use cookie. */
      singleUseWindow: TimeSpan;
      /** SameSite of the single-use cookie; `lax` when a navigation from another site must carry it. */
      sameSite: SameSite;
    }
  | {
      carrier: 'cookie';
      /** Lifetime of the token and of the cookie that carries it. */
      ttl: TimeSpan;
      sameSite: SameSite;
    }
  | { carrier: 'code'; ttl: TimeSpan }
  | { carrier: 'handoff'; ttl: TimeSpan };

/**
 * A new token kind also needs a `replacedTokensWhere` entry, and a link kind a handler in `open-link-token.ts`.
 * - `invitation`: its single-use window outlasts a magic-link sign-in plus an MFA challenge.
 * - Lax: `invitation`, which the click on a magic link in a mail client reads, and `sso-add-identity`, which a federation's callback reads.
 */
export const tokenPolicies = {
  invitation: { carrier: 'link', ttl: new TimeSpan(7, 'd'), singleUseWindow: new TimeSpan(30, 'm'), sameSite: 'lax' },
  magic: { carrier: 'link', ttl: new TimeSpan(15, 'm'), singleUseWindow: new TimeSpan(5, 'm'), sameSite: 'strict' },
  'mfa-challenge': { carrier: 'cookie', ttl: new TimeSpan(10, 'm'), sameSite: 'strict' },
  'sso-add-identity': { carrier: 'cookie', ttl: new TimeSpan(10, 'm'), sameSite: 'lax' },
  'step-up': { carrier: 'code', ttl: new TimeSpan(10, 'm') },
  'lti-registration': { carrier: 'handoff', ttl: new TimeSpan(1, 'h') },
  'lti-tool-registration': { carrier: 'handoff', ttl: new TimeSpan(1, 'h') },
  'lti-launch': { carrier: 'handoff', ttl: new TimeSpan(5, 'm') },
  'lti-nonce': { carrier: 'handoff', ttl: new TimeSpan(5, 'm') },
  'lti-handoff': { carrier: 'handoff', ttl: new TimeSpan(2, 'm') },
} as const satisfies Record<TokenKind, TokenPolicy>;

type TokenKindCarriedBy<C extends TokenPolicy['carrier']> = {
  [T in TokenKind]: (typeof tokenPolicies)[T]['carrier'] extends C ? T : never;
}[TokenKind];

/** Token kinds carried by an emailed link. */
export type LinkTokenKind = TokenKindCarriedBy<'link'>;

/** The emailed link URL; `redactText` redacts its secret from logs and traces by the `/invoke-token/` path. */
export const tokenLinkUrl = (kind: LinkTokenKind, rawToken: string) => `${appConfig.apiAuthUrl}/invoke-token/${kind}/${rawToken}`;

/** Link kinds a GET only holds; a magic link signs in on a GET only in the browser that asked for it. */
export type HeldLinkKind = Exclude<LinkTokenKind, 'magic'>;

/** Token kinds carried only by a cookie. */
export type CookieTokenKind = TokenKindCarriedBy<'cookie'>;

/** Token kinds carried by an emailed code. */
export type CodeTokenKind = TokenKindCarriedBy<'code'>;

/** Token kinds handed to another system. */
export type HandoffTokenKind = TokenKindCarriedBy<'handoff'>;

/** Token kinds issued to a person's address. */
export type AddressedTokenKind = Exclude<TokenKind, HandoffTokenKind>;

const isLinkTokenKind = (kind: TokenKind): kind is LinkTokenKind => tokenPolicies[kind].carrier === 'link';

/** The link token kinds as a runtime list. */
export const linkTokenKinds = tokenKinds.filter(isLinkTokenKind);

const isHeldLinkKind = (kind: LinkTokenKind): kind is HeldLinkKind => kind !== 'magic';

/** Every link kind a GET only holds. */
export const heldLinkKinds = linkTokenKinds.filter(isHeldLinkKind);

/** Whether a cookie name is a token kind's own cookie. */
export const isTokenKind = (name: string): name is TokenKind => Object.hasOwn(tokenPolicies, name);
