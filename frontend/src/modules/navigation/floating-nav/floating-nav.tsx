// review:unreviewed

import { useEffect, useState } from 'react';
import { useBodyClass } from '~/hooks/use-body-class';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { resetScrollVisibility, useScrollVisibility } from '~/hooks/use-scroll-visibility';
import { FloatingNavButton, type FloatingNavItem, labelCollapseDuration } from '~/modules/navigation/floating-nav/button';
import { useNavigationStore } from '~/modules/navigation/navigation-store';

interface FloatingNavProps {
  items: FloatingNavItem[];
  /** A change shows the buttons again. */
  resetTrigger?: unknown;
}

// The label's collapse plus a margin: buttons hide only once the text is gone
const labelCollapseMs = labelCollapseDuration + 50;

export function FloatingNav({ items, resetTrigger }: FloatingNavProps) {
  const isMobile = useBreakpointBelow('sm');
  const showButtons = useScrollVisibility(isMobile);
  const setFloatingNavActive = useNavigationStore((state) => state.setFloatingNavActive);

  useEffect(() => {
    if (resetTrigger !== undefined) resetScrollVisibility();
  }, [resetTrigger]);

  // A scroll down from the top collapses the label and hides the buttons at once: hold the button until the text goes.
  // A label that expanded off-screen never flashes its button: the hold starts only if the buttons showed before.
  const hasExpandedLabel = items.some((item) => item.label && item.labelVisible);
  const [previous, setPrevious] = useState({ hasExpandedLabel, showButtons });
  const [isLabelCollapsing, setIsLabelCollapsing] = useState(false);
  if (previous.hasExpandedLabel !== hasExpandedLabel || previous.showButtons !== showButtons) {
    setPrevious({ hasExpandedLabel, showButtons });
    if (hasExpandedLabel) setIsLabelCollapsing(false);
    else if (previous.hasExpandedLabel && previous.showButtons) setIsLabelCollapsing(true);
  }
  useEffect(() => {
    if (!isLabelCollapsing) return;
    const timeout = setTimeout(() => setIsLabelCollapsing(false), labelCollapseMs);
    return () => clearTimeout(timeout);
  }, [isLabelCollapsing]);

  const isActive = isMobile && items.some((item) => item.visible !== false);

  // CSS reads `isActive` through the body class, React through the store
  useBodyClass({ 'floating-nav': isActive });
  useEffect(() => {
    setFloatingNavActive(isActive);
    return () => setFloatingNavActive(false);
  }, [isActive, setFloatingNavActive]);

  if (items.length === 0) return null;

  return (
    <nav id="floating-nav" className="print:hidden">
      {items.map((item) => {
        const isItemVisible = (showButtons || (isLabelCollapsing && !!item.label)) && item.visible !== false;
        return <FloatingNavButton key={item.id} {...item} concealed={!isItemVisible} tabIndex={item.visible === false ? -1 : undefined} />;
      })}
    </nav>
  );
}
export type { FloatingNavItem } from '~/modules/navigation/floating-nav/button';
