// review:unreviewed

import { SearchIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useEventListener } from '~/hooks/use-event-listener';
import { FilterChip, MoreChipsButton, WordChip } from '~/modules/common/search/search-chip-items';
import { SearchChipsDialog } from '~/modules/common/search/search-chips-dialog';
import { searchDialogLayout } from '~/modules/common/search/search-dialog-bar';
import { SearchSpinner } from '~/modules/common/search/search-spinner';
import type { SearchChipsFieldProps } from '~/modules/common/search/types';
import { useFittingChips } from '~/modules/common/search/use-fitting-chips';
import { useSearchChips } from '~/modules/common/search/use-search-chips';
import { Button } from '~/modules/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/modules/ui/dialog';
import { cn } from '~/utils/cn';

/** Shows its chips while closed and opens as a dialog, which a pick or the search key closes. */
export function PhoneSearchChips({
  value,
  onSearch,
  onReset,
  label,
  dialogLabel = label,
  name,
  id,
  resultCount,
  isSearching = false,
  disabled,
  wide,
  className,
  groups,
  chips,
  recents = [],
  onSearchEnd,
  syntax,
  fold,
}: SearchChipsFieldProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const search = useSearchChips({ value, onSearch, onReset, onSearchEnd, chips, groups, syntax });
  const { words, inputRef, pickingKey, setPickingKey, hasAlternatives, hasChips } = search;

  const [isOpen, setIsOpen] = useState(false);
  const [fieldRise, setFieldRise] = useState<string>();

  // The dialog's bar (h-12, under the safe area) opens and closes centered on the field or the icon button
  const riseFromField = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    return rect && `max(0px, calc(${rect.top + rect.height / 2}px - env(safe-area-inset-top) - 1.5rem))`;
  };

  const { rowRef, moreCount, hiddenClass } = useFittingChips([...chips.map(({ key }) => key), ...words]);

  const open = (pickedChipKey: string | null = null) => {
    // Rendered within the tap: iOS opens its keyboard only for a focus inside the gesture
    flushSync(() => {
      setFieldRise(riseFromField());
      setPickingKey(pickedChipKey);
      setIsOpen(true);
    });
    if (!pickedChipKey) inputRef.current?.focus({ preventScroll: true });
  };

  // Measured again: the field may have replaced the icon button while the dialog was open
  const close = () => {
    setFieldRise(riseFromField());
    setIsOpen(false);
  };

  // Back changes the page behind the dialog, leaving the dialog to search a state no longer shown
  useEventListener(
    'popstate',
    () => {
      search.abandonTyped();
      close();
    },
    { enabled: isOpen },
  );

  return (
    <>
      {!wide && !hasChips ? (
        // A ghost, as a phone's view button is
        <Button
          ref={triggerRef}
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => open()}
          className="shrink-0"
        >
          <SearchIcon />
        </Button>
      ) : (
        <div
          className={cn(
            'more-contrast:border-(--edge-raised) relative flex h-10 min-w-0 grow items-center gap-2 rounded-md border border-transparent pl-1.5',
            className,
          )}
        >
          <button
            ref={triggerRef}
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            disabled={disabled}
            onClick={() => open()}
            className="focus-effect absolute inset-0 rounded-md"
          />
          <div className="pointer-events-none shrink-0">
            <SearchSpinner hasSearch={hasChips} isSearching={isSearching} className="mr-0 size-5" />
          </div>
          {hasChips ? (
            <div ref={rowRef} className="pointer-events-none relative flex min-w-0 grow items-center gap-1.5">
              {chips.map((chip, index) => (
                <FilterChip
                  key={chip.key}
                  chip={chip}
                  size="lg"
                  onPress={hasAlternatives(chip) ? () => open(chip.key) : undefined}
                  className={cn('shrink-0', hiddenClass(index))}
                />
              ))}
              {words.map((text, index) => (
                <WordChip
                  key={text}
                  text={text}
                  look={syntax?.describe(text)}
                  size="lg"
                  onPress={() => {
                    search.takeBackWord(text);
                    open();
                  }}
                  onRemove={() => search.removeWord(text)}
                  className={cn('shrink-0', hiddenClass(chips.length + index))}
                />
              ))}
              {moreCount > 0 && <MoreChipsButton count={moreCount} size="lg" onPress={() => open()} className="pointer-events-auto" />}
            </div>
          ) : (
            // The field's name stays its accessible name and the dialog's placeholder: this text fits a phone's row
            <span className="text-muted-foreground pointer-events-none truncate">{t('c:placeholder.search_list')}</span>
          )}
        </div>
      )}

      <Dialog
        open={isOpen}
        onOpenChange={(next) => {
          if (next) return;
          search.abandonTyped();
          close();
        }}
        // Base UI calls the latest render's callback: the query holds what the pick or commit just changed
        onOpenChangeComplete={(next) => {
          if (next) return;
          setPickingKey(null);
          onSearchEnd?.(search.query);
        }}
      >
        <DialogContent
          ref={popupRef}
          {...searchDialogLayout}
          className={cn(searchDialogLayout.className, 'p-0')}
          style={fieldRise ? { '--phone-rise': fieldRise } : undefined}
          initialFocus={() => (pickingKey ? popupRef.current : inputRef.current)}
          finalFocus={triggerRef}
        >
          <DialogTitle className="sr-only">{dialogLabel}</DialogTitle>
          <SearchChipsDialog
            {...{ search, groups, chips, recents, syntax, fold, id, name, resultCount, isSearching }}
            open={isOpen}
            onPick={close}
            label={dialogLabel}
            // Puts the icon where the closed field has it: the field's edge and its pl-1.5
            className="[--search-icon-size:1.25rem] [--search-icon-start:calc(0.875rem+1px)]"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
