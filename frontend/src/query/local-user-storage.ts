// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { isEmbedded } from '~/lib/embedded-context';
import { memoryBoot } from '~/lib/memory-boot';
import { settleOrReport } from '~/lib/monitoring';
import { offlineFilesStore } from '~/modules/attachment/offline/offline-files-store';
import { endSession, sweepForgottenUserDbs } from '~/modules/auth/end-session';
import { alertStore } from '~/modules/common/alerter/alert-store';
import { boardStore } from '~/modules/common/board/board-store';
import { unsavedStore } from '~/modules/common/form/unsaved-store';
import { navigationStore } from '~/modules/navigation/navigation-store';
import { seenStore } from '~/modules/seen/seen-store';
import { storedUserIds, userStorageKey, userStore } from '~/modules/user/user-store';
import { bindFrameUser } from '~/query/frame-storage';
import { bindLocalUserDb, closeLocalUserDb, getLocalUserDb, notifyLocalUserChange } from '~/query/local-user-db';
import { extraLocalUserStores } from '~/query/local-user-stores.app';
import { resetPersister, restoreFrameQueue, restorePersistedCache } from '~/query/persister';
import { queryClient } from '~/query/query-client';
import { longWaitMs } from '~/utils/waits';

export interface LocalUserStore {
  persist: { rehydrate: () => void | Promise<void> };
  getState: () => { reset: () => void };
}

/** Stores persisted in the per-user database's `kv` table; signed out, they live in memory alone. */
export const localUserStores = [seenStore, navigationStore, unsavedStore, alertStore, boardStore, offlineFilesStore, ...extraLocalUserStores];

let boundUserId: string | null = null;
let readyPromise: Promise<void> = Promise.resolve();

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

/** Resumes the queued writes whatever the cache has read since: the server arbitrates each by its stx. */
function resumeQueue(): void {
  warnMutationsWithoutDefaults();
  void queryClient.resumePausedMutations();
}

async function restoreQueryCache(): Promise<void> {
  await restorePersistedCache(queryClient);
  resumeQueue();
}

/** Every store but the unsaved values lives in memory here, and so do the queries. */
function bindFrame(userId: string): void {
  boundUserId = userId;
  bindFrameUser(userId);
  void unsavedStore.persist.rehydrate();
  restoreFrameQueue(queryClient);
  resumeQueue();
}

/** Offline, this device may hold the only copy of an edit: the browser is asked to spare the database when it clears space. */
function keepDatabaseOffline(): void {
  if (!onlineManager.isOnline() && getLocalUserDb()) void navigator.storage?.persist?.();
}

function bindLocalUser(userId: string): void {
  boundUserId = userId;
  const previous = getLocalUserDb();
  const db = bindLocalUserDb(userId);
  // On a second evaluation of this module, e.g. an HMR update, the database is bound and its cache in memory.
  if (db === previous) return;
  keepDatabaseOffline();
  resetPersister();
  const rehydrations = localUserStores.map((store) => store.persist.rehydrate());
  readyPromise = settleOrReport('local_user_db.bind', longWaitMs, Promise.all([...rehydrations, restoreQueryCache()])).then((answered) => {
    if (answered || getLocalUserDb() !== db) return;
    // The browser tab runs without a database until its next load. Closed and reset, a late read fills nothing:
    // it would put stored state over what the page loaded since.
    closeLocalUserDb();
    resetPersister();
    notifyLocalUserChange(null);
  });
}

function unbind(): void {
  boundUserId = null;
  closeLocalUserDb();
  bindFrameUser(null);
  resetPersister();
  // Nobody is bound by now: these resets persist nothing.
  for (const store of localUserStores) store.getState().reset();
  readyPromise = Promise.resolve();
}

function reconcileLocalUser(): void {
  const userId = memoryBoot ? null : userStore.getState().user?.id || null;
  if (userId === boundUserId) return;
  if (!userId) unbind();
  else if (isEmbedded) bindFrame(userId);
  else bindLocalUser(userId);
  notifyLocalUserChange(boundUserId);
}

/** Resolves once the stores rehydrated and the query cache is restored, or once the bind gave up on the database. */
export const localUserStorageReady = (): Promise<void> => readyPromise;

// Before the first bind: an anonymous session past its expiry has signed out by itself, and nothing loads under it.
const stored = userStore.getState();
if (stored.user?.isAnonymous && stored.session && Date.parse(stored.session.expiresAt) <= Date.now()) void endSession('expired');

onlineManager.subscribe(keepDatabaseOffline);
userStore.subscribe(reconcileLocalUser);
reconcileLocalUser();

// Finishes a database delete that a sign-out could not, e.g. while another browser tab held the database open.
void sweepForgottenUserDbs();

if (!memoryBoot) {
  // Another browser tab stored another signed-in user, or none: this tab boots again as the stored user, or signed out.
  window.addEventListener('storage', (event) => {
    if (event.key === userStorageKey && storedUserIds(event.newValue).userId !== userStore.getState().user?.id) void endSession('elsewhere');
  });
}
