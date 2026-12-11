// review status:unreviewed

import { checkForUpdate } from '~/utils/app-update';

let staleRelease = false;

/** Marks this release as stale after a newer release announces itself in another tab or wrote the store, and looks for the update: a worker it finds raises the reload prompt. */
export function markReleaseStale(): void {
  if (staleRelease) return;
  staleRelease = true;
  void checkForUpdate();
}

/** Whether a newer release runs beside this one, which must stop persisting. */
export const isReleaseStale = (): boolean => staleRelease;

/** Test-only: clears the sticky stale flag between tests. */
export function resetReleaseStale(): void {
  staleRelease = false;
}
