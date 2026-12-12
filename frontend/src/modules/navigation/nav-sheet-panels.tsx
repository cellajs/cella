// review status:unreviewed

import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Activity, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useEventListener } from '~/hooks/use-event-listener';
import type { TKey } from '~/lib/i18n-locales';
import { FocusTrap } from '~/modules/common/focus-trap';
import { collapseMotion, fadeMotion } from '~/modules/common/motion-presets';
import { sheeter } from '~/modules/common/sheeter/use-sheeter';
import { NavSheetDivider } from '~/modules/navigation/nav-sheet-divider';
import { navigationStore, useNavigationStore } from '~/modules/navigation/navigation-store';
import { InfoContent, InfoIndicator } from '~/modules/navigation/panels/info-content';
import { PreferencesContent, PreferencesIndicators } from '~/modules/navigation/panels/preferences-content';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

interface NavSheetPanelProps {
  id: string;
  label: TKey;
  /** Shown after the label while the panel is closed. */
  indicator?: ReactNode;
  children: ReactNode;
}

/** The closed body renders hidden: a lazy tool loads before the panel opens, and the hidden body polls nothing. */
function NavSheetPanel({ id, label, indicator, children }: NavSheetPanelProps) {
  const { t } = useTranslation();
  const navSheetPanel = useNavigationStore((state) => state.navSheetPanel);
  const toggleNavSheetPanel = useNavigationStore((state) => state.toggleNavSheetPanel);

  const isOpen = navSheetPanel === id;

  // Stays true until the collapse ends: the body shows during the collapse and the indicator only after the collapse
  const [isBodyVisible, setIsBodyVisible] = useState(isOpen);
  if (isOpen && !isBodyVisible) setIsBodyVisible(true);

  return (
    <div>
      <Button
        onClick={() => toggleNavSheetPanel(id)}
        aria-expanded={isOpen}
        className="w-full justify-between border-0"
        variant={isOpen ? 'secondary' : 'quiet'}
      >
        <span className="flex items-center gap-2">
          {t(label)}
          {!isBodyVisible && <span className="mount-fade flex items-center gap-2 duration-200">{indicator}</span>}
        </span>
        <ChevronDownIcon className={cn('text-muted-foreground transition-transform duration-200', isOpen && 'rotate-180')} />
      </Button>

      <motion.div
        initial={false}
        animate={isOpen ? collapseMotion.animate : collapseMotion.exit}
        transition={collapseMotion.transition}
        onAnimationComplete={() => {
          if (!isOpen) setIsBodyVisible(false);
        }}
        // The 4px either side holds the focus ring of full-width rows, which the clip would cut
        className="-mx-1 overflow-hidden px-1"
      >
        <Activity mode={isBodyVisible ? 'visible' : 'hidden'}>{children}</Activity>
      </motion.div>
    </div>
  );
}

/** On a phone, opens the panel's content in a bottom drawer and leaves the menu under it as it was. */
function NavSheetPanelRow({ id, label, indicator, children }: NavSheetPanelProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const openDrawer = () =>
    sheeter.getState().create(<div className="px-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">{children}</div>, {
      id: `${id}-panel`,
      triggerRef,
      title: t(label),
      side: 'bottom',
    });

  return (
    <Button ref={triggerRef} onClick={openDrawer} className="w-full justify-between border-0" variant="quiet">
      <span className="flex items-center gap-2">
        {t(label)}
        {indicator}
      </span>
      <ChevronRightIcon className="text-muted-foreground" />
    </Button>
  );
}

/** Matches the panel collapse: the bar and the panel under it arrive together. */
const pinGlideTiming: KeyframeAnimationOptions = { duration: collapseMotion.transition.duration * 1000, easing: 'ease-in-out' };

export function NavSheetPanels() {
  const isMobile = useBreakpointBelow('sm', false);

  if (!isMobile) return <NavSheetPanelBar />;

  return (
    <div className="relative mt-auto flex flex-col gap-1 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]">
      <NavSheetDivider className="absolute inset-x-0 top-0" />
      <NavSheetPanelRow id="preferences" label="c:preferences" indicator={<PreferencesIndicators />}>
        <PreferencesContent />
      </NavSheetPanelRow>
      <NavSheetPanelRow id="info" label="c:info" indicator={<InfoIndicator />}>
        <InfoContent />
      </NavSheetPanelRow>
    </div>
  );
}

function NavSheetPanelBar() {
  const navSheetPanel = useNavigationStore((state) => state.navSheetPanel);
  const toggleNavSheetPanel = useNavigationStore((state) => state.toggleNavSheetPanel);

  const hasOpenPanel = !!navSheetPanel;

  const barRef = useRef<HTMLDivElement>(null);
  const glideRef = useRef<Animation | null>(null);
  const paintedTopRef = useRef<number | null>(null);

  // The store write runs before React's commit: this listener reads where the bar is painted, a running glide included.
  useEffect(
    () =>
      navigationStore.subscribe((state, prev) => {
        if (!state.navSheetPanel !== !prev.navSheetPanel) paintedTopRef.current = barRef.current?.getBoundingClientRect().top ?? null;
      }),
    [],
  );

  useLayoutEffect(() => {
    const bar = barRef.current;
    const from = paintedTopRef.current;
    paintedTopRef.current = null;
    if (!bar || from === null) return;

    glideRef.current?.cancel();
    const offset = from - bar.getBoundingClientRect().top;
    glideRef.current = Math.abs(offset) >= 1 ? bar.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], pinGlideTiming) : null;
  }, [hasOpenPanel]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // An open hover card takes the first Escape; the next Escape closes the panel
    if (event.key === 'Escape' && hasOpenPanel && !isHoverContentOpen()) {
      event.stopPropagation();
      toggleNavSheetPanel(navSheetPanel);
    }
  };

  // Closes on a press outside the bar's card; React dispatches a portaled hover card's press through that card first.
  const insidePressRef = useRef<PointerEvent | null>(null);
  useEventListener(
    'pointerdown',
    (event) => {
      if (hasOpenPanel && event !== insidePressRef.current) toggleNavSheetPanel(navSheetPanel);
    },
    { enabled: hasOpenPanel },
  );

  return (
    <div ref={barRef} className={cn('relative z-20 mt-auto', hasOpenPanel && 'sticky bottom-0')} onKeyDown={handleKeyDown}>
      <AnimatePresence>
        {hasOpenPanel && <motion.div key="panel-overlay" {...fadeMotion} className="bg-overlay absolute right-0 bottom-full left-0 z-10 h-[200vh]" />}
      </AnimatePresence>

      <FocusTrap active={hasOpenPanel}>
        <div
          className={cn(
            'bg-card relative flex flex-col gap-1 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]',
            hasOpenPanel && 'max-h-dvh overflow-y-auto shadow-lg',
          )}
          onPointerDownCapture={(event) => {
            insidePressRef.current = event.nativeEvent;
          }}
        >
          {/* A bar lifted over the sheet by an open panel needs no divider */}
          {!hasOpenPanel && <NavSheetDivider className="absolute inset-x-0 top-0" />}
          <NavSheetPanel id="preferences" label="c:preferences" indicator={<PreferencesIndicators />}>
            <PreferencesContent />
          </NavSheetPanel>
          <NavSheetPanel id="info" label="c:info" indicator={<InfoIndicator />}>
            <InfoContent />
          </NavSheetPanel>
        </div>
      </FocusTrap>
    </div>
  );
}
