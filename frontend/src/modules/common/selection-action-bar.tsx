// review status:unreviewed

import { XIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useBodyClass } from '~/hooks/use-body-class';
import { useEventListener } from '~/hooks/use-event-listener';
import { shouldFireEvent } from '~/hooks/use-hotkeys';
import { announce } from '~/modules/common/announce';
import { CountBadge } from '~/modules/common/count-badge';
import { useDialoger } from '~/modules/common/dialoger/use-dialoger';
import { sheetLayerOf } from '~/modules/common/sheeter/sheet-layer';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

const barHidden = { opacity: 0, y: 16 };
const barTransition = { duration: 0.2, ease: 'easeOut' } as const;

interface SelectionActionBarProps {
  /** The bar hides while zero. */
  count: number;
  onClear: () => void;
  children: ReactNode;
}

/** Portaled to the body or the sheet's layer: a sticky or transformed ancestor would trap the floating bar. */
export function SelectionActionBar({ count, onClear, children }: SelectionActionBarProps) {
  const { t } = useTranslation();
  const confirming = useDialoger((state) => state.dialogs.some((dialog) => dialog.layout === 'dock' && dialog.open));

  const anchorRef = useRef<HTMLSpanElement>(null);
  const [sheetLayer, setSheetLayer] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSheetLayer(sheetLayerOf(anchorRef.current)), []);

  useBodyClass({ 'selection-active': count > 0 && !sheetLayer });

  const clearSelection = () => {
    onClear();
    if (anchorRef.current) announce(anchorRef.current, t('c:success.clear_selection'));
  };

  // Escape clears the selection unless a layer above, the confirmation or an edited field handles the key
  useEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || confirming || isHoverContentOpen()) return;
      if (shouldFireEvent(event, ['INPUT', 'TEXTAREA', 'SELECT'])) clearSelection();
    },
    { enabled: count > 0 },
  );

  return (
    <>
      <span ref={anchorRef} hidden />
      {createPortal(
        <AnimatePresence>
          {count > 0 && (
            <motion.div
              data-selection-bar
              initial={barHidden}
              animate={confirming ? barHidden : { opacity: 1, y: 0 }}
              exit={barHidden}
              transition={barTransition}
              // z-108 keeps the bar under the spotlight's dim (110) with the rest of the page
              className={cn(
                'bg-background shadow-floating inset-x-0 bottom-4 z-108 mx-auto flex w-fit items-center gap-2 rounded-lg p-2 in-[.text-editing]:invisible',
                sheetLayer ? 'absolute' : 'fixed',
              )}
            >
              <CountBadge count={count} className="absolute -top-2 -right-2" />

              <div className="flex items-center gap-2">{children}</div>

              <TooltipButton toolTipContent={t('c:clear_selection')} side="top">
                <Button variant="ghost" onClick={clearSelection}>
                  <XIcon />
                  <span className="max-lg:hidden">{t('c:clear')}</span>
                </Button>
              </TooltipButton>
            </motion.div>
          )}
        </AnimatePresence>,
        sheetLayer ?? document.body,
      )}
    </>
  );
}
