// review:unreviewed

import i18n from 'i18next';
import { appConfig } from 'shared';
import { toaster } from '~/modules/common/toaster/toaster';

// Thresholds for warning about low device storage.
const storageLowFreeBytes = 100 * 1024 * 1024;
const storageLowUsedRatio = 0.9;

const warnedKey = `${appConfig.slug}:storage-low-warned`;
let warnedHere = false;

// Deduplicates the warning across reloads within one browser tab session.
function hasWarned(): boolean {
  if (warnedHere) return true;
  try {
    return sessionStorage.getItem(warnedKey) === '1';
  } catch {
    return false;
  }
}

function rememberWarned() {
  warnedHere = true;
  try {
    sessionStorage.setItem(warnedKey, '1');
  } catch {
    // Fall back to in-memory `warnedHere` when sessionStorage is unavailable.
  }
}

function isStorageLow({ usage, quota }: StorageEstimate): boolean {
  if (usage === undefined || !quota) return false;
  return quota - usage < storageLowFreeBytes || usage / quota > storageLowUsedRatio;
}

/** Warns once per browser tab session when device storage is low or eviction limits cannot free space. */
export async function warnOnStoragePressure({ limitsReached }: { limitsReached: boolean }): Promise<void> {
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
  rememberWarned();
  toaster.warning(i18n.t('c:storage_low.text'), { id: 'storage-low' });
}
