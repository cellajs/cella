import { createHmac } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { CookieOptions } from 'hono/utils/cookie';
import { appConfig, type TokenKind } from 'shared';
import type { RequestContext } from '#/core/context';
import { env } from '#/env';
import { isTokenKind, type LinkTokenKind, type TokenPolicy, tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
import { safeEqual } from '#/utils/safe-equal';
import type { TimeSpan } from '#/utils/time-span';

/** Comma-separated `COOKIE_SECRET`: the first secret signs and any secret verifies, which allows a rotation. */
export const cookieSecrets = env.COOKIE_SECRET.split(',')
  .map((secret) => secret.trim())
  .filter(Boolean);

// Development runs plain http://localhost, where Secure and `__Host-` cookies are rejected.
const secure = appConfig.mode !== 'development';

// `__Host-` locks cookies to the app host: Secure, root path, no Domain attribute.
const prefix = secure ? ('host' as const) : undefined;

export type CookieName =
  | TokenKind
  | 'session'
  | 'embedded-browser-key'
  | 'session-step-up'
  | 'device-id'
  | 'totp-challenge'
  | 'passkey-challenge'
  | 'magic-requested'
  | `${LinkTokenKind}-held`
  | 'sso-recovery'
  | 'oauth-state';

/**
 * Cookies read on a navigation another site starts stay SameSite Lax, and a token kind's cookie follows its policy.
 * All others but the embedded browser key, sessions included, are same-origin only.
 */
const laxCookies = new Set<CookieName>(['oauth-state', 'device-id', 'magic-requested']);
const isLaxCookie = (name: CookieName) => {
  if (!isTokenKind(name)) return laxCookies.has(name);
  const policy: TokenPolicy = tokenPolicies[name];
  return (policy.carrier === 'link' || policy.carrier === 'cookie') && policy.sameSite === 'lax';
};

const versionedCookieName = (name: CookieName) => `${appConfig.slug}-${name}-${appConfig.cookieVersion}`;

/** Effective wire name: hono prepends `__Host-` when the prefix option is active. */
export const authCookieName = (name: CookieName) => `${prefix === 'host' ? '__Host-' : ''}${versionedCookieName(name)}`;

// A named algorithm keeps CodeQL from reading a cookie's random content as a password it hashes too fast.
const cookieMacAlgorithm = 'sha256';

/** Covers the cookie's name and expiry too: a value signed for one cookie never reads as another. */
const cookieMac = (secret: string, versionedName: string, expiresAt: number, content: string) =>
  createHmac(cookieMacAlgorithm, secret).update(`${versionedName}\n${expiresAt}\n${content}`).digest('base64url');

/** `<content>.<expiresAt>.<mac>` in every mode: the value opens only as this cookie and only before its max age. */
export const sealAuthCookie = (name: CookieName, content: string, maxAgeSeconds: number) => {
  const versionedName = versionedCookieName(name);
  // Whole seconds: a fraction adds a dot to the sealed value and reads back as another number.
  const expiresAt = Math.floor(Date.now() / 1000 + maxAgeSeconds);
  return `${content}.${expiresAt}.${cookieMac(cookieSecrets[0], versionedName, expiresAt, content)}`;
};

/** The content of a sealed value, or undefined when the MAC fails for every secret or the value is past its expiry. */
const openAuthCookie = (name: CookieName, sealed: string): string | undefined => {
  const macAt = sealed.lastIndexOf('.');
  const expiresAtAt = macAt > 0 ? sealed.lastIndexOf('.', macAt - 1) : -1;
  if (expiresAtAt < 0) return undefined;

  const content = sealed.slice(0, expiresAtAt);
  const expiresAt = Number(sealed.slice(expiresAtAt + 1, macAt));
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return undefined;

  const presented = sealed.slice(macAt + 1);
  const versionedName = versionedCookieName(name);
  const macMatches = cookieSecrets.some((secret) => safeEqual(presented, cookieMac(secret, versionedName, expiresAt, content)));
  return macMatches ? content : undefined;
};

/** The embedded browser key is sent from a frame on another site. Browsers accept its Secure flag on localhost. */
const cookieAttributes = (name: CookieName) => {
  if (name === 'embedded-browser-key') return { secure: true, sameSite: 'none', partitioned: true } as const;
  return { secure, sameSite: isLaxCookie(name) ? 'lax' : 'strict' } as const;
};

/** Sets a signed auth cookie. */
export const setAuthCookie = (ctx: RequestContext, name: CookieName, content: string, timeSpan: TimeSpan) => {
  // A lifetime from a stored expiry has milliseconds; the cookie and its seal take whole seconds.
  const maxAge = Math.floor(timeSpan.seconds());
  const options = { path: '/', prefix, httpOnly: true, maxAge, ...cookieAttributes(name) } satisfies CookieOptions;
  setCookie(ctx, versionedCookieName(name), sealAuthCookie(name, content, maxAge), options);
};

/** Reads an auth cookie's content; a missing, forged, transplanted or expired value reads as undefined. */
export const getAuthCookie = (ctx: Context, name: CookieName) => {
  const sealed = getCookie(ctx, versionedCookieName(name), prefix);
  return sealed ? openAuthCookie(name, sealed) : undefined;
};

/** Deletes an auth cookie; the browser keeps it unless the attributes match the ones it was set with. */
export const deleteAuthCookie = (ctx: Context, name: CookieName) =>
  deleteCookie(ctx, versionedCookieName(name), { path: '/', prefix, httpOnly: true, ...cookieAttributes(name) });
