// review status:unreviewed

import { AnimatePresence, motion, PresenceContext } from 'motion/react';
import type { ReactNode } from 'react';
import { fadeMotion } from '~/modules/common/motion-presets';

// The old content leaves in half the time the new takes: the swap reads as one move
const fastExit = { opacity: 0, transition: { duration: 0.08 } };

/** Starts mounting content at the top of the sheet's scroll container; a stable ref callback runs only on mount. */
function scrollToTop(element: HTMLElement | null) {
  const scroller = element?.closest('[data-slot="scroll-area-viewport"], [data-slot="drawer-content"]');
  if (scroller) scroller.scrollTop = 0;
}

/** On a `contentKey` change, the old content fades out in place and the new content fades in at the top. */
export function ContentKeyTransition({ contentKey, children }: { contentKey?: string; children: ReactNode }) {
  if (!contentKey) return children;

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={contentKey} ref={scrollToTop} className="flex flex-1 flex-col" {...fadeMotion} exit={fastExit}>
        {/* Children skip their own `exit`: one that mounts during the fade-out would hold the swap forever */}
        <PresenceContext.Provider value={null}>{children}</PresenceContext.Provider>
      </motion.div>
    </AnimatePresence>
  );
}
