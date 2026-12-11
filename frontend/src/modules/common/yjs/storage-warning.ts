// review status:unreviewed

import i18n from 'i18next';
import { appConfig } from 'shared';
import { toaster } from '~/modules/common/toaster/toaster';

/** The device runs low on storage below this much free space, or past `storageLowUsedRatio` of its quota. */
const storageLowFreeBytes = 100 * 1024 * 1024;
const storageLowUsedRatio = 0.9;

const warnedKey = `${appConfig.slug}:storage-low-warned`;
let warnedHere = false;

/** True once this tab session warned; a reload keeps it, and each boot's eviction does not warn again. */
function hasWarned(): boolean {
  if (warnedHere) return true;
  try {
    return sessionStorage.getItem(warnedKey) === '1';
  } catch {
    return false;
  }
}

function markWarned() {
  warnedHere = true;
  try {
    sessionStorage.setItem(warnedKey, '1');
  } catch {
    // Storage blocked: `warnedHere` alone remembers the warning for this page.
  }
}

function isStorageLow({ usage, quota }: StorageEstimate): boolean {
  if (usage === undefined || !quota) return false;
  return quota - usage < storageLowFreeBytes || usage / quota > storageLowUsedRatio;
}

/**
 * Edits stored on the device survive a closed tab only while there is room for them.
 * `limitsReached`: the stored documents hit their limits and none can be evicted, since each holds unsynced edits.
 */
export async function warnOnStoragePressure({ limitsReached = false }: { limitsReached?: boolean } = {}): Promise<void> {
  if (hasWarned()) return;
  let low = limitsReached;
  if (!low) {
    try {
      const estimate = await navigator.storage?.estimate?.();
      low = !!estimate && isStorageLow(estimate);
    } catch {
      return;
    }
  }
  if (!low || hasWarned()) return;
  markWarned();
  toaster.warning(i18n.t('c:storage_low.text'), { id: 'storage-low' });
}
