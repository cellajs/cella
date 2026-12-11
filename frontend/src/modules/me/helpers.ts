// review status:unreviewed

import { getMe } from 'sdk';
import { endSession } from '~/modules/auth/end-session';
import { userStore } from '~/modules/user/user-store';

/** Fetches `/me` into the user store; a different user than the live one ends this tab's session as `replaced`. */
export const getAndSetMe = async () => {
  const me = await getMe();
  const live = userStore.getState().user;

  // The cache and queued writes are the live user's: kept under a new session, they would reach another account.
  if (live && live.id !== me.user.id) void endSession('replaced');
  else userStore.getState().setMe(me);

  return me.user;
};
