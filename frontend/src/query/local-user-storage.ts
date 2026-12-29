// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { isEmbedded } from '~/lib/embedded-context';
import { settleOrReport } from '~/lib/monitoring';
import { endSession, sweepForgottenUserDbs } from '~/modules/auth/sign-out/end-session';
import { storedUserIds, userStorageKey, userStore } from '~/modules/user/user-store';
import { bindFrameUser } from '~/query/frame-storage';
import { localUserStores } from '~/query/idb-kv-storage';
import { bindLocalUserDb, closeLocalUserDb, getLocalUserDb, notifyLocalUserChange } from '~/query/local-user-db';
import { resetPersister, restoreFrameQueue, restorePersistedCache } from '~/query/persister';
import { queryClient } from '~/query/query-client';
import { longWaitMs } from '~/utils/waits';

let boundUserId: string | null = null;
let readyPromise: Promise<void> = Promise.resolve();

/** Resolves once the stores rehydrated and the query cache is restored, or once the bind gave up on the database; at once with none bound. */
export const localUserStorageReady = (): Promise<void> => readyPromise;

/** Binds the per-user database to whoever is signed in, for the page's lifetime. */
export function initLocalUserStorage(): void {
  // Before the first bind: an anonymous session past its expiry has signed out by itself, and nothing loads under it.
  const stored = userStore.getState();
  if (stored.user?.isAnonymous && stored.session && Date.parse(stored.session.expiresAt) <= Date.now()) void endSession('expired');

  onlineManager.subscribe(keepDatabaseOffline);
  userStore.subscribe(reconcileLocalUser);
  reconcileLocalUser();

  // Finishes a database delete that a sign-out could not, e.g. while another browser tab held the database open.
  void sweepForgottenUserDbs();

  // Another browser tab stored another signed-in user, or none: this tab boots again as the stored user, or signed out.
  window.addEventListener('storage', (event) => {
    if (event.key === userStorageKey && storedUserIds(event.newValue).userId !== userStore.getState().user?.id) void endSession('elsewhere');
  });
}

/** Offline, this device may hold the only copy of an edit: the browser is asked to spare the database when it clears space. */
function keepDatabaseOffline(): void {
  if (!onlineManager.isOnline() && getLocalUserDb()) void navigator.storage?.persist?.();
}

function reconcileLocalUser(): void {
  const userId = userStore.getState().user?.id || null;
  if (userId === boundUserId) return;
  if (!userId) unbind();
  else if (isEmbedded) bindFrame(userId);
  else bindLocalUser(userId);
  notifyLocalUserChange(boundUserId);
}

function unbind(): void {
  boundUserId = null;
  closeLocalUserDb();
  bindFrameUser(null);
  resetPersister();
  // Nobody is bound by now: these resets persist nothing.
  for (const { store } of localUserStores) store().getState().reset();
  readyPromise = Promise.resolve();
}

/** Only the stores with `keepInFrame` are stored here: the other stores and the queries live in memory. */
function bindFrame(userId: string): void {
  boundUserId = userId;
  bindFrameUser(userId);
  for (const { store, keepInFrame } of localUserStores) if (keepInFrame) void store().persist.rehydrate();
  restoreFrameQueue(queryClient);
  resumeQueue();
}

/** Resumes the queued writes whatever the cache has read since: the server arbitrates each, an update by its edit times. */
function resumeQueue(): void {
  warnMutationsWithoutDefaults();
  void queryClient.resumePausedMutations();
}

/** A restored mutation without a `mutationFn` fails its replay: its module set its defaults after the restore. */
function warnMutationsWithoutDefaults(): void {
  const keys = queryClient
    .getMutationCache()
    .getAll()
    .filter((mutation) => mutation.state.isPaused && !mutation.options.mutationFn)
    .map((mutation) => mutation.options.mutationKey);
  if (keys.length === 0) return;
  console.warn('[QueryPersister] Restored mutations without a mutationFn; import their query.ts from the <name>-module.ts file', keys);
}

function bindLocalUser(userId: string): void {
  boundUserId = userId;
  const db = bindLocalUserDb(userId);
  keepDatabaseOffline();
  resetPersister();
  const rehydrations = localUserStores.map(({ store }) => store().persist.rehydrate());
  readyPromise = settleOrReport('local_user_db.bind', longWaitMs, Promise.all([...rehydrations, restoreQueryCache()])).then((succeeded) => {
    if (succeeded || getLocalUserDb() !== db) return;
    // The browser tab runs without a database until its next load. Closed and reset, a late read fills nothing:
    // it would put stored state over what the page loaded since.
    closeLocalUserDb();
    resetPersister();
    notifyLocalUserChange(null);
  });
}

async function restoreQueryCache(): Promise<void> {
  await restorePersistedCache(queryClient);
  resumeQueue();
}
