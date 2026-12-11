// review status:unreviewed

import { signOut } from 'sdk';
import { appConfig } from 'shared';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { ApiError } from '~/lib/api';
import { boundaryOf } from '~/lib/boundary';
import { isEmbedded } from '~/lib/embedded-context';
import { settleOrReport } from '~/lib/tracing';
import { flushYjsStore } from '~/modules/common/yjs/yjs-store';
import type { MeUser } from '~/modules/me/types';
import { disablePushSubscription } from '~/modules/notification/use-push-subscription';
import { seenStore } from '~/modules/seen/seen-store';
import { storedUserIds, userStore } from '~/modules/user/user-store';
import { closeLocalUserDb, sweepLocalUserDbs } from '~/query/local-user-db';
import { resetPersister } from '~/query/persister';
import { queryClient } from '~/query/query-client';
import { getRouter } from '~/routes/-router-instance';
import { stringifySearch } from '~/routes/-search-serializer';
import { longWaitMs, shortWaitMs } from '~/utils/wait-for';

/** Why a tab stops being its user; each value is a row of the table in `cella/docs/CLIENT.md`. */
export type SessionEnd = 'sign-out' | 'lost' | 'elsewhere' | 'expired' | 'replaced';

interface Ending {
  /** `both` forgets the user and the last user from the hint; `none` keeps the hint another tab wrote. */
  forget: 'both' | 'user' | 'none';
  /** A kept database closes with its offline work, for the same user's next session. */
  deleteDatabase: boolean;
  /** The page to load next: a path, `here` to reload, or null to stay when nothing has rendered yet. */
  load: string | null;
}

/** Whether the page needs an account and may leave to sign in; an embedded page reloads in its frame. */
const onAppPage = () => !isEmbedded && boundaryOf(getRouter().state.matches.map((match) => match.staticData)) === 'app';

const endings: Record<SessionEnd, (user: MeUser | null, redirect?: string) => Ending> = {
  'sign-out': (_user, redirect) => ({ forget: 'both', deleteDatabase: true, load: safeRedirectPath(redirect) ?? appConfig.aboutUrl }),
  // Nothing signs an anonymous account back in: the browser forgets the account and becomes a visitor again.
  lost: (user, redirect) =>
    user?.isAnonymous
      ? { forget: 'both', deleteDatabase: true, load: onAppPage() ? appConfig.aboutUrl : 'here' }
      : { forget: 'user', deleteDatabase: false, load: onAppPage() ? `/auth/authenticate${stringifySearch({ redirect })}` : 'here' },
  elsewhere: () => ({ forget: 'none', deleteDatabase: false, load: 'here' }),
  expired: () => ({ forget: 'both', deleteDatabase: true, load: null }),
  replaced: () => ({ forget: 'user', deleteDatabase: false, load: 'here' }),
};

/**
 * Deletes the database of every user this browser no longer knows: the stored user's and the last user's stay.
 * Skipped in an embedded document: it stores no user, and other frames hold their databases open.
 */
export const sweepForgottenUserDbs = async (): Promise<void> => {
  if (isEmbedded) return;
  await sweepLocalUserDbs(() => Object.values(storedUserIds())).catch((error) =>
    console.error('[localUserDb] Deleting the databases of forgotten users failed:', error),
  );
};

/**
 * Seen marks and the push unsubscribe go first: both need the session, and a kept subscription notifies the next user.
 * @throws when the request failed or went unanswered: the session may still work.
 */
async function endOnServer(): Promise<void> {
  await settleOrReport('sign_out.last_requests', shortWaitMs, Promise.allSettled([seenStore.getState().flush(), disablePushSubscription()]));
  try {
    await signOut({ signal: AbortSignal.timeout(longWaitMs) });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }
}

async function end(reason: SessionEnd, user: MeUser | null, redirect?: string): Promise<void> {
  const ending = endings[reason](user, redirect);
  if (reason === 'sign-out') await endOnServer();

  // Before any wait: a queued write that resumes meanwhile would replay on the browser's next session.
  resetPersister();
  queryClient.clear();

  // Yjs edits commit before the database closes, which a kept one holds for the same user's next session.
  if (reason !== 'expired') await settleOrReport('end_session.yjs_flush', shortWaitMs, flushYjsStore());

  // Another tab may have written the hint last; nulling the user closes the database and resets every per-user store.
  const forget = storedUserIds().userId === (user?.id ?? null) ? ending.forget : 'none';
  if (forget === 'both') userStore.getState().reset();
  else if (forget === 'user') userStore.setState({ user: null, isSystemAdmin: false, session: null });
  else closeLocalUserDb();

  // The badge belongs to the service worker, which outlives this page.
  if (forget !== 'none' && 'clearAppBadge' in navigator) void navigator.clearAppBadge().catch(() => {});

  // After the reset, which leaves no user to keep. Other tabs see the delete and close their connection.
  if (ending.deleteDatabase) await settleOrReport('end_session.sweep', shortWaitMs, sweepForgottenUserDbs());

  if (ending.load === 'here') window.location.reload();
  else if (ending.load) window.location.assign(ending.load);
}

let running: Promise<void> | null = null;

/**
 * With no stored user only a sign-out runs: the server may hold a session the store never named.
 * @throws when a sign-out's request failed or went unanswered: the session may still work, and nothing was cleared.
 */
export function endSession(reason: SessionEnd, { redirect }: { redirect?: string } = {}): Promise<void> {
  const { user } = userStore.getState();
  if (!user && reason !== 'sign-out') return Promise.resolve();
  running ??= end(reason, user, redirect).finally(() => {
    running = null;
  });
  return running;
}
