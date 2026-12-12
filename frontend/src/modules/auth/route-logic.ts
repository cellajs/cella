// review status:unreviewed

import { type ParsedLocation, redirect } from '@tanstack/react-router';
import type { z } from 'zod';
import { ApiError } from '~/lib/api';
import { authStore } from '~/modules/auth/auth-store';
import { resolvePostAuthRedirect } from '~/modules/auth/post-auth-redirect';
import { mfaChallengeQueryOptions } from '~/modules/auth/query';
import type { authenticateRouteSearchParamsSchema } from '~/modules/auth/search-params-schemas';
import { joinsWaitlist } from '~/modules/auth/sign-up-link';
import { meKeys, meQueryOptions, readMe } from '~/modules/me/query';
import { userStore } from '~/modules/user/user-store';
import { queryClient } from '~/query/query-client';
import type { RouteCause } from '~/routes/-router-instance';

/** @throws the sign-in redirect on a 401; any other failure goes to the error boundary: only a 401 means signed out. */
export async function requireSession(location: ParsedLocation): Promise<void> {
  if (userStore.getState().user) return;
  try {
    await readMe();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    throw redirect({ to: '/auth/authenticate', search: { redirect: location.pathname + location.searchStr } });
  }
}

/** Hydrates the user without blocking paint on `/me`; the query cache reports a failure. */
export function publicLayoutBeforeLoad({ location, cause }: { location: ParsedLocation; cause: RouteCause }): void {
  if (cause !== 'enter' || location.pathname === '/auth/sign-out') return;
  readMe().catch(() => {});
}

type AuthenticateSearch = z.output<typeof authenticateRouteSearchParamsSchema>;

/** A signed-in visitor leaves; after a magic-link or institution sign-in the cookie is valid while the store is empty. */
export async function authenticateBeforeLoad({
  cause,
  search,
  location,
}: {
  cause: RouteCause;
  search: AuthenticateSearch;
  location: ParsedLocation;
}): Promise<void> {
  if (cause === 'enter' && userStore.getState().user?.isAnonymous) {
    throw redirect({ to: '/auth/sign-out', search: { redirect: location.pathname + location.searchStr }, replace: true });
  }

  authStore.getState().reset();
  if (search.waitlist && joinsWaitlist && !search.tokenId) authStore.getState().setStep('waitlist', '');

  // Probed on every pass, so a sign-in made on this page reaches the confirm step too.
  if (search.tokenId) {
    try {
      await queryClient.query(meQueryOptions());
    } catch {
      queryClient.removeQueries({ queryKey: meKeys.all, exact: true }); // No valid session -> sign-up or sign-in steps
    }
    return;
  }

  if (cause !== 'enter') return;

  if (!userStore.getState().user) {
    try {
      await readMe();
    } catch {
      return;
    }
  }

  throw redirect({ to: resolvePostAuthRedirect(search.redirect), replace: true });
}

/** The second-factor page completes the MFA challenge a sign-in left in this browser's cookie. */
export async function mfaBeforeLoad(): Promise<void> {
  await queryClient.query({ ...mfaChallengeQueryOptions, staleTime: 0 }).catch(() => {
    throw redirect({ to: '/auth/authenticate', replace: true });
  });
}
