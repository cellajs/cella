// review:unreviewed

import { AnimatePresence, motion, PresenceContext } from 'motion/react';
import type { ReactNode } from 'react';
import { fadeMotion } from '~/modules/common/motion-presets';

const fastExit = { opacity: 0, transition: { duration: 0.08 } };

function scrollToTop(element: HTMLElement | null) {
  const scroller = element?.closest('[data-slot="scroll-area-viewport"], [data-slot="drawer-content"]');
  if (scroller) scroller.scrollTop = 0;
}

export function ContentKeyTransition({ contentKey, children }: { contentKey?: string; children: ReactNode }) {
  if (!contentKey) return children;

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={contentKey} ref={scrollToTop} className="flex flex-1 flex-col" {...fadeMotion} exit={fastExit}>
        {/* Children skip their own `exit`: one that mounts during the fade-out would hold the swap forever */}
        <PresenceContext value={null}>{children}</PresenceContext>
      </motion.div>
    </AnimatePresence>
  );
}
