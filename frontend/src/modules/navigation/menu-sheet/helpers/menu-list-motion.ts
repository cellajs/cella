// review status:unreviewed

import { collapseMotion } from '~/modules/common/motion-presets';

/** Clips only while the list opens or closes: rows that a hide or show moves in stay visible. */
export const menuListMotion = {
  ...collapseMotion,
  initial: { ...collapseMotion.initial, overflow: 'hidden' },
  animate: { ...collapseMotion.animate, transitionEnd: { overflow: 'visible' } },
  exit: { ...collapseMotion.exit, overflow: 'hidden' },
};

/** Motion's default layout transition is 0.45 s and ends slowly: a moved row is nearly in place at 0.3 s. */
export const menuRowLandSeconds = 0.3;

/** Wait for a closed list to open before a row hides into it; the 50 ms covers the frames before the open starts. */
export const menuListOpenMs = collapseMotion.transition.duration * 1000 + 50;
