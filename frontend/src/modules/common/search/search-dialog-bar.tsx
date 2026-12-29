// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchCloseButton } from '~/modules/common/search/search-buttons';
import { DialogClose } from '~/modules/ui/dialog';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** Below `sm`, a search dialog fills the screen and its results scroll under a field that stays at the top. */
export const searchDialogLayout = {
  className: tw('max-sm:flex max-sm:flex-col max-sm:overflow-hidden max-sm:pt-[env(safe-area-inset-top)]'),
  // A drag on the viewport would scroll the page behind: iOS scroll lock fails once the toolbar collapses
  viewportClassName: 'max-sm:touch-none',
};

interface SearchDialogBarProps {
  children: ReactNode;
  /** True when the field holds typed text or chips. */
  hasSearch: boolean;
  onClear: () => void;
}

/** The X clears a search, and on an empty field closes the dialog: a second press ends the search. */
export function SearchDialogBar({ children, hasSearch, onClear }: SearchDialogBarProps) {
  const { t } = useTranslation();

  return (
    // The bar sets the height and edge of its search field
    <div
      data-slot="search-dialog-bar"
      className="flex shrink-0 items-center border-b **:data-[slot=combobox-search-input]:h-12 *:data-[slot=combobox-search-input-wrapper]:h-12 *:data-[slot=combobox-search-input-wrapper]:min-w-0 *:data-[slot=combobox-search-input-wrapper]:flex-1 *:data-[slot=combobox-search-input-wrapper]:border-b-0"
    >
      {children}
      <div className="flex h-12 shrink-0 items-center px-1.5">
        <DialogClose
          render={
            <SearchCloseButton
              aria-label={hasSearch ? t('c:clear_resource', { resource: t('c:search') }) : t('c:close')}
              className={cn(hasSearch && 'text-muted-foreground')}
            />
          }
          // A clearing press keeps focus in the field for the next words
          onMouseDown={(event) => {
            if (hasSearch) event.preventDefault();
          }}
          onClick={(event) => {
            if (!hasSearch) return;
            event.preventBaseUIHandler();
            onClear();
          }}
        />
      </div>
    </div>
  );
}
