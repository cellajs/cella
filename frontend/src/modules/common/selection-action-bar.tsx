// review status:unreviewed

import { CheckIcon, XIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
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

/** Briefly replaces the bar's actions to report the last action's outcome, with an optional undo or retry. */
interface SelectionReceipt {
  /** A new id shows the receipt again, so a repeat of the same action restarts it. */
  id: number;
  text: string;
  failed?: boolean;
  action?: { label: string; onClick: () => void };
}

const receiptHoldMs = 2600;

const barHidden = { opacity: 0, y: 16 };
const barTransition = { duration: 0.2, ease: 'easeOut' } as const;

interface SelectionActionBarProps {
  /** The bar hides while zero. */
  count: number;
  onClear: () => void;
  receipt?: SelectionReceipt | null;
  /** Called once the receipt has held long enough, or its action ran. */
  onReceiptEnd?: () => void;
  children: ReactNode;
}

/** Portaled to the body or the sheet's layer: a sticky or transformed ancestor would trap the floating bar. */
export function SelectionActionBar({ count, onClear, receipt, onReceiptEnd, children }: SelectionActionBarProps) {
  const { t } = useTranslation();
  const confirming = useDialoger((state) => state.dialogs.some((dialog) => dialog.layout === 'dock' && dialog.open));

  const anchorRef = useRef<HTMLSpanElement>(null);
  const [sheetLayer, setSheetLayer] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSheetLayer(sheetLayerOf(anchorRef.current)), []);

  useBodyClass({ 'selection-active': count > 0 && !sheetLayer });

  // The hold stores the receipt's id: a receipt that unmounts under the pointer never gets its pointerleave
  const [heldId, setHeldId] = useState<number | null>(null);
  const isHeld = !!receipt && heldId === receipt.id;
  const endReceipt = useEffectEvent(() => onReceiptEnd?.());
  useEffect(() => {
    if (!receipt || isHeld) return;
    const timer = setTimeout(() => endReceipt(), receiptHoldMs);
    return () => clearTimeout(timer);
  }, [receipt, isHeld]);

  // A face swap drops focus to the body without a blur event: `hadFocusRef` stays true, and the new face takes focus
  const barRef = useRef<HTMLDivElement>(null);
  const hadFocusRef = useRef(false);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar || !hadFocusRef.current || document.activeElement !== document.body) return;
    (bar.querySelector<HTMLElement>('[data-receipt] button') ?? bar.querySelector<HTMLElement>('[data-receipt], button'))?.focus();
  }, [receipt?.id]);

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
              ref={barRef}
              data-selection-bar
              onFocus={() => {
                hadFocusRef.current = true;
              }}
              onBlur={(event) => {
                hadFocusRef.current = !!barRef.current?.contains(event.relatedTarget);
              }}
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

              {receipt ? (
                <div
                  key={receipt.id}
                  data-receipt
                  role="status"
                  tabIndex={-1}
                  className="mount-fade flex h-10 items-center gap-2 pl-3 text-sm font-medium whitespace-nowrap focus-visible:outline-none"
                  onPointerEnter={() => setHeldId(receipt.id)}
                  onPointerLeave={() => setHeldId(null)}
                  onFocus={(event) => event.target.matches(':focus-visible') && setHeldId(receipt.id)}
                  onBlur={() => setHeldId(null)}
                >
                  {receipt.failed ? <XIcon className="text-destructive size-4" /> : <CheckIcon className="text-success size-4" />}
                  {receipt.text}
                  {receipt.action && (
                    <Button
                      variant="ghost"
                      className="ml-1"
                      onClick={() => {
                        receipt.action?.onClick();
                        onReceiptEnd?.();
                      }}
                    >
                      {receipt.action.label}
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2">{children}</div>

                  <TooltipButton toolTipContent={t('c:clear_selection')} side="top">
                    <Button variant="ghost" onClick={clearSelection}>
                      <XIcon />
                      <span className="max-lg:hidden">{t('c:clear')}</span>
                    </Button>
                  </TooltipButton>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        sheetLayer ?? document.body,
      )}
    </>
  );
}
