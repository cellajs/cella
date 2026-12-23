// review:unreviewed

import { SuggestionMenu } from '@blocknote/core/extensions';
import { useExtension } from '@blocknote/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { Drawer, DrawerContent } from '~/modules/ui/drawer';
import { cn } from '~/utils/cn';
import { getScrollParent } from '~/utils/scroll-parent';

/** Space kept between the typed line and the sheet. */
const caretGapPx = 12;

/** Scrolls the typed line above `sheetTop`: the sheet opens over the line the browser keeps above the keyboard. */
function revealTypedLine(sheetTop: number) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const overlap = range.getBoundingClientRect().bottom + caretGapPx - sheetTop;
  if (overlap <= 0 || !range.startContainer.parentElement) return;
  // BlockNote's container sets `overflow: auto` with nothing to scroll: the walk goes on to one that has.
  let scroller = getScrollParent(range.startContainer.parentElement);
  while (scroller instanceof HTMLElement && scroller.scrollHeight <= scroller.clientHeight) scroller = getScrollParent(scroller);
  scroller.scrollBy({ top: overlap });
}

/** Seats the sheet on the on-screen keyboard (Base UI's keyboard provider does so only for a field inside the sheet), then reveals the typed line. */
function seatSheet(sheet: HTMLDivElement) {
  const viewport = window.visualViewport;
  if (!viewport) return;

  const keyboardInset = () => Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height);
  const update = () => {
    sheet.style.setProperty('--keyboard-inset', `${keyboardInset()}px`);
    sheet.style.setProperty('--visual-viewport-height', `${viewport.height}px`);
  };
  // The sheet grows once BlockNote has loaded the items; `offsetHeight` ignores the transform it slides in with.
  const reveal = new ResizeObserver(() => revealTypedLine(window.innerHeight - keyboardInset() - sheet.offsetHeight));

  update();
  reveal.observe(sheet);
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  return () => {
    reveal.disconnect();
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
  };
}

/** The box of a suggestion menu, in the dropdown menu's look and below `sm` in a bottom sheet; the editor's `aria-controls` holds its id. */
export function SuggestionList({ children }: { children: ReactNode }) {
  const isMobile = useBreakpointBelow('sm');
  const suggestionMenu = useExtension(SuggestionMenu);

  const list = (
    <div
      id="bn-suggestion-menu"
      role="listbox"
      className={cn(
        'bn-suggestion-menu flex flex-col overflow-y-auto',
        isMobile
          ? 'max-h-[calc(var(--visual-viewport-height,100dvh)/2)] px-2 pb-[calc(0.5rem+var(--bottom-inset))] in-[.keyboard-open]:pb-2'
          : 'bg-popover text-popover-foreground max-h-[40vh] min-w-56 rounded-md border p-1 shadow-md',
      )}
    >
      {children}
    </div>
  );
  if (!isMobile) return list;

  // Not modal and no focus move: the focus stays in the editor, where typing goes on filtering the list.
  return (
    <Drawer open modal={false} onOpenChange={(open) => !open && suggestionMenu.closeMenu()}>
      <DrawerContent
        ref={seatSheet}
        data-overlay="dropdown"
        hideOverlay
        initialFocus={false}
        finalFocus={false}
        // With no scrim, the floating ring is the sheet's edge against the page.
        className="mb-(--keyboard-inset) [--sheet-edge-shadow:var(--shadow-floating)]"
      >
        {list}
      </DrawerContent>
    </Drawer>
  );
}

interface SuggestionRowProps {
  /** Place in the list: the editor's `aria-activedescendant` identifies the row by it. */
  index: number;
  icon: ReactNode;
  title: string;
  /** Muted text at the row's end, such as the digit key that picks it. */
  hint?: ReactNode;
  selected: boolean;
  onClick: () => void;
}

export function SuggestionRow({ index, icon, title, hint, selected, onClick }: SuggestionRowProps) {
  const rowRef = useRef<HTMLButtonElement>(null);

  // Scrolls the list only: `scrollIntoView` would move the page with it.
  useEffect(() => {
    const row = rowRef.current;
    const list = row?.parentElement;
    if (!selected || !row || !list) return;
    const inset = Number.parseFloat(getComputedStyle(list).paddingTop);
    const rowBox = row.getBoundingClientRect();
    const listBox = list.getBoundingClientRect();
    if (rowBox.top < listBox.top + inset) list.scrollTop -= listBox.top + inset - rowBox.top;
    else if (rowBox.bottom > listBox.bottom - inset) list.scrollTop += rowBox.bottom - listBox.bottom + inset;
  }, [selected]);

  return (
    <button
      ref={rowRef}
      id={`bn-suggestion-menu-item-${index}`}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      // BlockNote's shadcn theme resets icons without a size-* class in an unlayered rule: only `!` outranks it.
      className="aria-selected:bg-accent aria-selected:text-accent-foreground not-aria-selected:hover:bg-hover max-sm:text-md flex h-9 shrink-0 cursor-default items-center gap-3.5 rounded-sm px-2 text-start text-sm select-none max-sm:h-10 [&_svg]:size-4! [&_svg]:shrink-0"
      // A press keeps the focus in the editor.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {icon}
      <span className="flex-1 truncate">{title}</span>
      {/* The sheet shows no digits: a phone's keyboard picks a row by tap. */}
      {hint !== undefined && <span className="text-muted-foreground mx-1 text-xs max-sm:hidden">{hint}</span>}
    </button>
  );
}
