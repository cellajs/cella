// review:unreviewed

import { isEmbedded } from '~/lib/embedded-context';
import { pinToPlatform, showInFrame } from '~/lib/embedded-frame';
import { isPageVisible, onPageVisibilityChange } from '~/lib/page-visibility';
import { queryClient } from '~/query/query-client';
import { router } from '~/routes/router';
import { settleWithin, shortWaitMs } from '~/utils/waits';

/** A page out of view on another site gets no animation frames. */
const nextFrame = (callback: () => void) => {
  if (isPageVisible()) requestAnimationFrame(callback);
  else setTimeout(callback, 1000 / 60);
};

/** Resolves once a page has rendered and two frames in a row saw no route load and no fetch: its content is painted. */
const firstContentShown = () =>
  new Promise<void>((resolve) => {
    let rendered = false;
    let quietFrames = 0;
    const stopWatching = router.subscribe('onRendered', () => {
      rendered = true;
    });
    const check = () => {
      quietFrames = rendered && router.state.status === 'idle' && !queryClient.isFetching() ? quietFrames + 1 : 0;
      if (quietFrames < 2) return nextFrame(check);
      stopWatching();
      resolve();
    };
    nextFrame(check);
  });

/** Media stops with the page out of view, as a tab that unmounts stops it; in a hidden browser tab it plays on. */
const pauseMedia = () => {
  if (isPageVisible() || document.hidden) return;
  for (const media of document.querySelectorAll<HTMLMediaElement>('audio, video')) media.pause();
};

/** Pins an embedded page in the platform's page; under a platform that does not pin, the page scrolls in its own frame. */
export async function initEmbeddedFrame() {
  if (!isEmbedded) return;
  const root = document.documentElement;
  root.dataset.embedded = 'framed';
  // Watched from the start: the first page may render before the platform responds
  const shown = firstContentShown();
  await pinToPlatform();
  root.dataset.embedded = 'pinned';
  onPageVisibilityChange(pauseMedia);
  // A page that keeps fetching shows anyway
  await settleWithin(shortWaitMs, shown);
  showInFrame();
}
