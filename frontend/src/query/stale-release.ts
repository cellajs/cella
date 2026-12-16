// review:reviewed by:flipvanhaaren (2026-12-16, 5de51e4f)

import { checkForUpdate } from '~/lib/app-update';

let staleRelease = false;

/** Records that this release is stale after a newer release announces itself in another tab or wrote the store, and looks for the update: a worker it finds raises the reload prompt. */
export function setReleaseStale(): void {
  if (staleRelease) return;
  staleRelease = true;
  void checkForUpdate();
}

/** Whether a newer release runs beside this one, which then writes none of the stored queries. */
export const isReleaseStale = (): boolean => staleRelease;

/** An answer from an API on another release looks for this page's update; an answer that names no release says nothing. */
export function noteApiRelease(release: string | null): void {
  if (release && release !== __APP_VERSION__) void checkForUpdate();
}

/** Test-only: clears the sticky stale flag between tests. */
export function resetReleaseStale(): void {
  staleRelease = false;
}
