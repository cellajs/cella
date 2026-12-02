import { useEffect } from 'react';
import type { Bundle } from 'sdk';
import { refreshBundleOf } from '~/modules/bundle/query';
import type { QueryOrgContext } from '~/query/types';

/**
 * Waits before each refresh while a bundle is building, the last one repeating. The server allows 120 refreshes an hour
 * per person, and the packer's notification settles a bundle sooner wherever it reaches the server.
 */
const refreshDelaysMs = [15_000, 30_000, 60_000, 120_000];

type BundlePath = QueryOrgContext & { bundleId: string };

/** One schedule per bundle, whoever asks for it: the card and the dialog over it refresh a bundle once. */
const schedules = new Map<string, { holders: number; stop: () => void }>();

/** Refreshes one bundle on the schedule of `refreshDelaysMs` while the tab is visible; returns the stop. */
function refreshOnSchedule(path: BundlePath) {
  let attempt = 0;
  let timer = 0;
  let stopped = false;

  const refresh = async () => {
    if (document.visibilityState !== 'visible') return document.addEventListener('visibilitychange', resume, { once: true });
    // A refusal, such as the hourly cap, waits for the next turn like any answer
    await refreshBundleOf(path).catch(() => undefined);
    if (!stopped) schedule();
  };
  function resume() {
    void refresh();
  }
  function schedule() {
    timer = window.setTimeout(resume, refreshDelaysMs[Math.min(attempt++, refreshDelaysMs.length - 1)]);
  }

  schedule();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', resume);
  };
}

function hold(path: BundlePath) {
  const held = schedules.get(path.bundleId);
  if (held) held.holders++;
  else schedules.set(path.bundleId, { holders: 1, stop: refreshOnSchedule(path) });
  return () => {
    const current = schedules.get(path.bundleId);
    if (!current || --current.holders > 0) return;
    current.stop();
    schedules.delete(path.bundleId);
  };
}

/** Refreshes the bundles that are building while the caller is mounted and the tab is visible: a fallback for a lost notification. */
export function useRefreshBuilding(bundles: readonly Pick<Bundle, 'id' | 'tenantId' | 'organizationId' | 'status'>[]) {
  // One string, so a list rebuilt with the same bundles keeps the schedule
  const key = bundles
    .filter(({ status }) => status === 'building')
    .map(({ id, tenantId, organizationId }) => `${tenantId}/${organizationId}/${id}`)
    .join(',');

  useEffect(() => {
    if (!key) return;
    const releases = key.split(',').map((entry) => {
      const [tenantId, organizationId, bundleId] = entry.split('/');
      return hold({ tenantId, organizationId, bundleId });
    });
    return () => {
      for (const release of releases) release();
    };
  }, [key]);
}
