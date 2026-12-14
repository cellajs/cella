// review:unreviewed

import type { Context } from 'hono';
import { appConfig } from 'shared';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { maxLength } from '#/db/utils/constraints';

/** Resolves the post-auth path and validates `redirectPath`, which may come unchecked from a token or a cookie. */
export const resolvePostAuthRedirectPath = ({ redirectPath, mfaPath }: { redirectPath?: string | null; mfaPath?: string | null }) => {
  const explicitRedirect = safeRedirectPath(redirectPath, maxLength.field);

  if (mfaPath) {
    return explicitRedirect ? `${mfaPath}?redirect=${encodeURIComponent(explicitRedirect)}` : mfaPath;
  }

  return explicitRedirect ?? appConfig.defaultRedirectPath;
};

/** Redirects a navigation to a frontend URL; after a form post a 303 makes the browser follow with a GET (RFC 9110 §15.4.4). */
export const navigationRedirect = (ctx: Context, url: string | URL): Response => ctx.redirect(url, ctx.req.method === 'POST' ? 303 : 302); // nosec
