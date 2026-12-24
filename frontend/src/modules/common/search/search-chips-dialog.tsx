// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isTouchInteraction } from '~/lib/input-modality';
import { ComboboxSearchInput } from '~/modules/common/search/combobox-search-input';
import { countText } from '~/modules/common/search/count-text';
import { FilterChip, WordChip } from '~/modules/common/search/search-chip-items';
import { SearchDialogBar } from '~/modules/common/search/search-dialog-bar';
import { SearchOptionsList } from '~/modules/common/search/search-options';
import type { SearchChip, SearchChipsFieldProps, SearchSelection } from '~/modules/common/search/types';
import type { SearchChips } from '~/modules/common/search/use-search-chips';
import { Combobox, ComboboxList } from '~/modules/ui/combobox';
import { ScrollArea } from '~/modules/ui/scroll-area';
import { cn } from '~/utils/cn';

interface SearchChipsDialogProps
  extends Pick<
    SearchChipsFieldProps,
    'groups' | 'chips' | 'recents' | 'syntax' | 'fold' | 'label' | 'id' | 'name' | 'resultCount' | 'isSearching' | 'note'
  > {
  search: SearchChips;
  /** The phone field's dialog state; a dialog that holds only the search leaves it open. */
  open?: boolean;
  /** Called after a pick applied, also for Enter with no row highlighted, which commits the typed word. */
  onPick?: () => void;
  /** Rows after the options, each picking a `result` selection; with them, even empty, the count shows in the bar. */
  results?: ReactNode;
  /** Rows opened lately, each picking a `result` selection: at rest they follow the latest recent search, above the filters. */
  recentlyOpened?: ReactNode;
  /** Shown under the list, for a search that found nothing. */
  placeholder?: ReactNode;
  /** Sets `--search-icon-size` and `--search-icon-start`, the rows' icon column, which the field's icon centers on. */
  className?: string;
}

/** The body of a search dialog: the field, its chips, the options list and any results. */
export function SearchChipsDialog({
  search,
  open = true,
  onPick,
  results,
  recentlyOpened,
  placeholder,
  className,
  groups,
  chips,
  recents = [],
  syntax,
  fold,
  label,
  id,
  name,
  resultCount,
  isSearching = false,
  note,
}: SearchChipsDialogProps) {
  const { t } = useTranslation();
  const { words, typedText, typingWord, inputRef, pickingKey, setPickingKey, pickingChip, pickingGroup, hasAlternatives, hasChips, hasSearch } =
    search;

  const pick = (selection: SearchSelection | null) => {
    if (!selection) return;
    search.apply(selection);
    onPick?.();
  };

  // A pressed chip's alternatives fill the list alone, as in a list search's popup
  const isPicking = !!pickingChip && !!pickingGroup;
  // A host with results passes them also while it holds none
  const hasResults = results !== undefined;

  const pressFilterChip = (chip: SearchChip) => {
    setPickingKey(chip.key === pickingKey ? null : chip.key);
    // A choice between chips needs no keyboard over it
    if (isTouchInteraction()) inputRef.current?.blur();
  };

  return (
    <div className={cn('flex min-h-0 flex-col max-sm:flex-1 sm:rounded-lg sm:shadow-2xl', className)}>
      <Combobox<SearchSelection>
        {...search.comboboxProps}
        open={open}
        openOnInputClick={false}
        onValueChange={pick}
        // On touch the keyboard's search key would pick a highlighted first row nobody chose
        autoHighlight={!isTouchInteraction()}
      >
        <SearchDialogBar hasSearch={hasSearch} onClear={search.clear}>
          <ComboboxSearchInput
            ref={inputRef}
            data-autofocus
            {...{ id, name, hasSearch, isSearching }}
            aria-label={label}
            placeholder={label}
            truncatePlaceholder
            enterKeyHint="search"
            value={typedText}
            onKeyDown={(event) => search.handleKeyDown(event, () => pick({ type: 'text' }))}
            // The bar's size-5 icon centers on the rows' icon column, and the text starts where theirs does
            className="pl-[calc((var(--search-icon-size)-1.25rem)/2)] text-base sm:text-lg"
            wrapClassName="pl-[calc(var(--search-icon-start)+(var(--search-icon-size)-1.25rem)/2)]"
          />
          {/* A phone field's list states the count in its text row; a dialog with results shows it here */}
          <span
            role="status"
            className={cn('text-muted-foreground shrink-0 pl-2 text-sm whitespace-nowrap tabular-nums', hasResults ? 'max-sm:sr-only' : 'sr-only')}
          >
            {resultCount && countText(t, resultCount, { found: true })}
          </span>
        </SearchDialogBar>

        {hasChips && (
          <div className="flex flex-wrap gap-1.5 border-b py-2 pr-2 pl-(--search-icon-start)">
            {chips.map((chip) => (
              <FilterChip
                key={chip.key}
                chip={chip}
                size="lg"
                isPicking={chip.key === pickingKey}
                onPress={hasAlternatives(chip) ? () => pressFilterChip(chip) : undefined}
              />
            ))}
            {words.map((text) => (
              <WordChip
                key={text}
                text={text}
                look={syntax?.describe(text)}
                size="lg"
                onPress={() => search.pressWord(text)}
                onRemove={() => search.removeWord(text)}
              />
            ))}
          </div>
        )}

        {note && !isPicking && <div className="border-b border-dashed py-2.5 pr-2 pl-(--search-icon-start)">{note}</div>}

        <ScrollArea
          className="flex min-h-0 flex-col max-sm:flex-1 sm:h-[45vh]"
          viewportClassName="min-h-0 overscroll-none pb-[env(safe-area-inset-bottom)]"
          // Scrolling means reading what is below the keyboard
          onTouchMove={() => inputRef.current?.blur()}
        >
          <ComboboxList className="h-full max-h-none overflow-visible p-0">
            <SearchOptionsList
              {...{ pickingChip, pickingGroup, typingWord, groups, recents, hasChips, resultCount, fold, recentlyOpened }}
              isResultPending={isSearching || search.isPending}
              hideTextRow={hasResults}
            />
            {/* Under the filter rows a line sets the results apart */}
            {!isPicking && results && <div className="not-first:border-t not-first:border-dashed">{results}</div>}
          </ComboboxList>
          {!isPicking && placeholder}
        </ScrollArea>
      </Combobox>
    </div>
  );
}
