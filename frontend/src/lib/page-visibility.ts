// review:unreviewed

import { useSyncExternalStore } from 'react';
import { isEmbedded } from '~/lib/embedded-context';
import { settleWithin } from '~/utils/waits';

/** An embedded page starts out of view: an LTI platform may load it before the person opens its tab, and keep it after. */
let isInView = !isEmbedded;
const viewListeners = new Set<() => void>();

/** False in a hidden browser tab, and in an embedded page out of view: `document.hidden` knows only the browser tab. */
export const isPageVisible = () => isInView && (typeof document === 'undefined' || !document.hidden);

export function onPageVisibilityChange(listener: () => void): () => void {
  viewListeners.add(listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    viewListeners.delete(listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

export const whenPageVisible = (): Promise<void> =>
  isPageVisible()
    ? Promise.resolve()
    : new Promise((resolve) => {
        const stop = onPageVisibilityChange(() => {
          if (!isPageVisible()) return;
          stop();
          resolve();
        });
      });

/** Waits only in an embedded page the person has not opened yet: any other page loads because someone asked for it. */
export const whenPageOpened = (): Promise<void> => (isEmbedded ? whenPageVisible() : Promise.resolve());

export const usePageVisible = () => useSyncExternalStore(onPageVisibilityChange, isPageVisible);

/** A browser reports a frame in view within a few of its frames; one out of view on another site it may never report. */
const viewReportMs = 100;

const viewReported = new Promise<void>((resolve) => {
  if (!isEmbedded) return resolve();
  new IntersectionObserver((entries) => {
    isInView = entries[entries.length - 1].isIntersecting;
    resolve();
    for (const listener of viewListeners) listener();
  }).observe(document.documentElement);
});

/** Resolves once `isPageVisible` holds for a page that just loaded. */
export const pageVisibilityKnown = () => settleWithin(viewReportMs, viewReported);
