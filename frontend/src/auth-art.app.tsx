// review:unreviewed

import { useBreakpointBelow } from '~/hooks/use-breakpoints';
// Static, or the art trails the column: a lazy import suspends, and React holds a fallback's content back 300ms.
import { MorphAnimation } from '~/modules/common/morph-animation/morph-animation';

/** The art behind the sign-in pages' column. */
export function AuthArt() {
  const isMobile = useBreakpointBelow('sm');

  // Overscan below 1 zooms in to crop the colony; the zoom magnifies motion, hence the lower speed
  return <MorphAnimation variant="colony" grid={192} overscan={isMobile ? 0.26 : 0.31} speed={0.4} />;
}
