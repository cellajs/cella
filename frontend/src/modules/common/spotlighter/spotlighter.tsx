// review:unreviewed

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useEventListener } from '~/hooks/use-event-listener';
import { spotlighter, useSpotlighter } from '~/modules/common/spotlighter/spotlighter-store';
import { cn } from '~/utils/cn';
import { isComposingKey } from '~/utils/is-composing-key';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

const dismissTop = () => spotlighter.getState().stack.at(-1)?.onDismiss();

/** The one page-dim layer. */
export function Spotlighter() {
  const hasSpotlight = useSpotlighter((state) => state.stack.length > 0);
  const region = useSpotlighter((state) => state.stack.at(-1)?.region);

  // A closing overlay fades out in place: `shownRegion` keeps the last region once the stack is empty
  const [shownRegion, setShownRegion] = useState(region);
  if (hasSpotlight && region !== shownRegion) setShownRegion(region);

  useEventListener(
    'keydown',
    (event) => {
      if (isComposingKey(event)) return;
      // Leave Esc to a layer on top: a handler that prevented it, or an open tooltip or hover card
      if (event.key === 'Escape' && !event.defaultPrevented && !isHoverContentOpen()) dismissTop();
    },
    { enabled: hasSpotlight },
  );

  // Stays mounted: `hidden` fades it out through a discrete transition and @starting-style fades it back in
  const layer = (
    <div
      hidden={!hasSpotlight}
      className={cn(
        'bg-overlay inset-0 z-110 transition-[opacity,display] transition-discrete duration-200 starting:opacity-0 [&[hidden]]:opacity-0',
        shownRegion ? 'absolute' : 'fixed',
      )}
      onClick={dismissTop}
      aria-hidden="true"
    />
  );

  return shownRegion ? createPortal(layer, shownRegion) : layer;
}
