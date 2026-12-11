// review status:unreviewed

/** Props for motion/react; a component's own transition is a constant in its file, never a number in JSX. */

/** A part that joins, leaves or is swapped by key: a fade on the shortest tier. */
export const fadeMotion = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.15 },
};

/** Two parts trading places (`AnimatePresence mode="wait"`). */
export const swapMotion = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.15 },
};

/** For a toggle: height lays out every frame, and a block shown at first paint mounts with `initial={false}`. */
export const collapseMotion = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: { duration: 0.2, ease: 'easeInOut' as const },
};

/** For `AnimatePresence mode="popLayout"`; a `MotionConfig` around the panes passes the transition on. */
export const scaleInMotion = {
  initial: { scale: 0.9, opacity: 0 },
  animate: { scale: 1, opacity: 1 },
  transition: { type: 'spring', bounce: 0, duration: 0.4 } as const,
};
