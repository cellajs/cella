import { redirect } from '@tanstack/react-router';
import { redeemLtiHandoff } from 'sdk';
import type { NotificationLinkSearch } from 'shared/notification-link';
import { ApiError } from '~/lib/api';
import { keepEmbeddedSessionToken, takeEmbeddedHandoffCode } from '~/lib/embedded-context';
import { startSignedInApp } from '~/modules/common/app/route-logic';
import { readMe } from '~/modules/me/query';
import { userStore } from '~/modules/user/user-store';
import { isNetworkError } from '~/query/offline/network-retry';
import { getEmbeddedChannelRoute } from '~/utils/channel-route';

type RouteCause = 'preload' | 'enter' | 'stay';

/**
 * A frame cannot sign anyone in: a visit without a session ends in the error notice for `embedded_session_missing`.
 * @throws `embedded_handoff_failed` on a network failure after taking the code: only a new launch brings a new code.
 */
export async function embedLayoutBeforeLoad(cause: RouteCause): Promise<void> {
  if (!userStore.getState().user) {
    const code = takeEmbeddedHandoffCode();
    try {
      if (code) keepEmbeddedSessionToken((await redeemLtiHandoff({ body: { code } })).token);
      await readMe();
    } catch (error) {
      if (code && isNetworkError(error)) throw Object.assign(new Error(), { name: 'embedded_handoff_failed' });
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      throw Object.assign(new Error(), { name: 'embedded_session_missing' });
    }
  }
  if (cause === 'enter') await startSignedInApp();
}

/** A finished LTI launch lands on `/embed/n`, which forwards to the channel's embedded page. */
export function embeddedLinkBeforeLoad(search: NotificationLinkSearch): never {
  const route = getEmbeddedChannelRoute(search);
  throw redirect({ to: route.to, params: route.params, replace: true });
}
