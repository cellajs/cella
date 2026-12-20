// review:unreviewed

import { askPresentation, onPresentationChange, sayReady } from '~/lib/embedded-presentation';
import { uiStore } from '~/modules/common/ui-store';
import { queryClient } from '~/query/query-client';
import { router } from '~/routes/router';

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
      if (quietFrames < 2) return void requestAnimationFrame(check);
      stopWatching();
      resolve();
    };
    requestAnimationFrame(check);
  });

/** An embedded page shows in the platform's color scheme, and tells a platform that covers it when its first content shows. */
export async function initEmbeddedPresentation() {
  // Watched from the start: the first page may render before the platform answers
  const shown = firstContentShown();
  const presentation = await askPresentation();
  if (!presentation) return;

  uiStore.getState().setMode(presentation.color_scheme);
  onPresentationChange((colorScheme) => uiStore.getState().setMode(colorScheme));
  if (!presentation.covered) return;
  await shown;
  sayReady();
}
