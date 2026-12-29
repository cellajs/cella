// review:unreviewed

import { getMe } from 'sdk';
import { endSession } from '~/modules/auth/sign-out/end-session';
import { dropPushSubscription } from '~/modules/notification/use-push-subscription';
import { userStore } from '~/modules/user/user-store';

/** Fetches `/me` into the user store; a different user than the current one ends this tab's session as `replaced`. */
export async function fetchAndSetMe() {
  const me = await getMe();
  const { user: current, lastUser } = userStore.getState();

  // The cache and queued writes are the current user's: kept under a new session, they would reach another account.
  if (current && current.id !== me.user.id) {
    void endSession('replaced');
    return me.user;
  }

  // A session that expired leaves its push subscription: the next user of this browser would see the last user's notifications.
  if (lastUser && lastUser.id !== me.user.id) void dropPushSubscription().catch(() => {});
  userStore.getState().setMe(me);
  return me.user;
}
