// review status:unreviewed

import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { z } from 'zod';
import { booleanSearchParam, errorSearchSchema } from '~/modules/common/search-params-schemas';

/** An unsafe redirect reads as absent. */
const redirectSearchSchema = z
  .string()
  .optional()
  .transform((redirect) => safeRedirectPath(redirect));

export const authenticateRouteSearchParamsSchema = z.object({
  tokenId: z.string().optional(),
  redirect: redirectSearchSchema,
  /** Opens the waitlist form; ignored unless sign-up is closed and the waitlist open. */
  waitlist: booleanSearchParam,
});

export const ssoEntryRouteSearchParamsSchema = z.object({ redirect: redirectSearchSchema });

export const authErrorRouteSearchParamsSchema = z.object({ tokenId: z.string().optional() }).extend(errorSearchSchema.shape);

/** `uid` is the authorization server's interaction id. */
export const consentRouteSearchParamsSchema = z.object({ uid: z.string() });

/** `force`, for an account that is gone, skips the unsaved-work question; `redirect` defaults to the about page. */
export const signOutRouteSearchParamsSchema = z.object({ force: booleanSearchParam, redirect: z.string().optional() });

/** `provider` names the OAuth provider whose callback sent the person to verify their address. */
export const emailVerificationRouteSearchParamsSchema = z.object({ provider: z.string().optional() });
