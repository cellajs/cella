// review:unreviewed

import { type ReactNode, useEffect, useRef } from 'react';

/** The box of a suggestion menu, in the dropdown menu's look; the editor's `aria-controls` names its id. */
export function SuggestionList({ children }: { children: ReactNode }) {
  return (
    <div
      id="bn-suggestion-menu"
      role="listbox"
      className="bn-suggestion-menu bg-popover text-popover-foreground flex max-h-[40vh] min-w-56 flex-col overflow-y-auto rounded-md border p-1 shadow-md"
    >
      {children}
    </div>
  );
}

interface SuggestionRowProps {
  /** Place in the list: the editor's `aria-activedescendant` names the row by it. */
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
      className="aria-selected:bg-accent aria-selected:text-accent-foreground not-aria-selected:hover:bg-hover flex h-9 shrink-0 cursor-default items-center gap-3.5 rounded-sm px-2 text-start text-sm select-none [&_svg]:size-4! [&_svg]:shrink-0"
      // A press keeps the focus in the editor.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {icon}
      <span className="flex-1 truncate">{title}</span>
      {hint !== undefined && <span className="text-muted-foreground mx-1 text-xs">{hint}</span>}
    </button>
  );
}
