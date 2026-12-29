// review:unreviewed

import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { type KeyboardEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useEventListener } from '~/hooks/use-event-listener';
import { isTouchInteraction } from '~/lib/input-modality';
import { countText } from '~/modules/common/search/count-text';
import { SearchClearButton } from '~/modules/common/search/search-buttons';
import { FilterChip, MoreChipsButton, WordChip } from '~/modules/common/search/search-chip-items';
import { SearchOptionsList } from '~/modules/common/search/search-options';
import { SearchSpinner } from '~/modules/common/search/search-spinner';
import type { SearchChip, SearchChipsFieldProps, SearchOption, SearchOptionGroup, SearchSelection } from '~/modules/common/search/types';
import { useFittingChips } from '~/modules/common/search/use-fitting-chips';
import { useSearchChips } from '~/modules/common/search/use-search-chips';
import { Combobox, ComboboxList } from '~/modules/ui/combobox';
import { skipPasswordManagers } from '~/modules/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/modules/ui/input-group';
import { cn } from '~/utils/cn';
import { isComposingKey } from '~/utils/is-composing-key';
import { tw } from '~/utils/tw';

interface PickedOption {
  group: SearchOptionGroup;
  option: SearchOption;
  /** The value a swap gives up for `option`. */
  released?: string;
}

/** Whether, once `picked` applies, a many-value filter has an unchosen value or a one-value filter has none chosen. */
const canAddFilter = (groups: SearchOptionGroup[], picked: PickedOption) =>
  groups.some((group) => {
    const chosen = new Set(group.options.filter((option) => option.isSelected).map(({ value }) => value));
    if (group.key === picked.group.key) {
      if (picked.released) chosen.delete(picked.released);
      if (picked.option.isSelected) chosen.delete(picked.option.value);
      else chosen.add(picked.option.value);
    }
    return group.options.length > 0 && (group.onReplace ? chosen.size < group.options.length : chosen.size === 0);
  });

const connectedClass = tw(
  'ring-ring focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-offset-0 dark:bg-card border-transparent shadow-[0_8px_24px_-4px_rgb(0_0_0/0.16),0_24px_48px_-12px_rgb(0_0_0/0.2)] ring-2 dark:shadow-[0_12px_32px_rgb(0_0_0/0.6),0_32px_64px_rgb(0_0_0/0.55)]',
);

/** Keeps one line with "+N" at rest; in use it wraps every chip over the page, keeping the bar's height. */
export function InlineSearchChips({
  value,
  onSearch,
  onReset,
  label,
  name,
  id,
  resultCount,
  isSearching = false,
  note,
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
  const fieldRef = useRef<HTMLDivElement>(null);

  const search = useSearchChips({ value, onSearch, onReset, onSearchEnd, chips, groups, syntax });
  const { words, typedText, typingWord, inputRef, pickingKey, setPickingKey, pickingChip, pickingGroup, hasAlternatives, hasChips, hasSearch } =
    search;

  const [isOpen, setIsOpen] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);

  const hasOptions = groups.some((group) => group.options.length > 0) || recents.length > 0;
  const isConnected = isOpen && (hasOptions || !!note);
  // Above the row Enter runs while typing, under the filters at rest; a chip's alternatives show alone
  const noteRow = note && !pickingChip && (
    <div className="border-dashed px-(--search-icon-start) py-2.5 not-first:border-t not-last:border-b">{note}</div>
  );

  // On touch a chip press opens the options without focusing the field: a tapped button takes no focus
  const isInUse = hasFocus || isOpen;
  const { rowRef, moreCount, hiddenClass } = useFittingChips([...chips.map(({ key }) => key), ...words], !isInUse);

  const close = () => {
    setPickingKey(null);
    setIsOpen(false);
    // Outside the optional call: without `onSearchEnd` its argument never runs, and the word would stay in the input
    const query = search.commitTyped();
    onSearchEnd?.(query);
  };

  // Without focus in the field, no blur reports a press outside it, e.g. after a chip press on touch
  useEventListener(
    'pointerdown',
    ({ target }) => {
      if (target instanceof Node && !fieldRef.current?.contains(target)) close();
    },
    { enabled: isOpen && !hasFocus, capture: true },
  );

  /** With a mouse the field closes; on touch the input's blur closes it and drops the keyboard. */
  const endSearch = () => {
    if (!isTouchInteraction()) return close();
    // Flushed so the blur below sees the options closed
    flushSync(() => setIsOpen(false));
    inputRef.current?.blur();
  };

  const clearOrClose = () => {
    // Focus stays where it is, and the X now closes the field
    if (hasSearch) return search.clear();
    // Blurring the focused input or X ends the field's use
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && fieldRef.current?.contains(focused)) focused.blur();
    else close();
  };

  const pressFilterChip = (chip: SearchChip) => {
    setPickingKey(chip.key === pickingKey ? null : chip.key);
    setIsOpen(true);
    // In the input the arrow keys walk the options; touch keeps its keyboard down for a choice between chips
    if (!isTouchInteraction()) inputRef.current?.focus();
  };

  const pick = (selection: SearchSelection | null) => {
    if (!selection) return;
    search.apply(selection);
    if (selection.type === 'text') endSearch();
    else if (selection.type !== 'option') setIsOpen(false);
    // The options stay open while a filter can take another value; touch ends the search on any pick
    else if (!canAddFilter(groups, { ...selection, released: pickingChip?.value })) setIsOpen(false);
    else if (isTouchInteraction()) endSearch();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement> & { preventBaseUIHandler: () => void }) => {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'Escape' && (typedText || isConnected)) {
      // Inline options let Escape bubble, which would close a sheet around the field
      event.preventBaseUIHandler();
      event.stopPropagation();
      if (typedText) search.abandonTyped();
      else if (pickingChip) setPickingKey(null);
      else close();
    } else if (event.key === 'Escape') {
      event.currentTarget.blur();
    } else if (event.key === 'ArrowDown' && !isOpen) {
      setIsOpen(true);
    } else {
      search.handleKeyDown(event, endSearch);
    }
  };

  return (
    // Holds the field's one line in the bar; its layer sits above the list and below a sticky page header
    <div
      ref={fieldRef}
      data-in-use={isInUse || undefined}
      className={cn('relative z-30 h-10 min-w-0 grow', className)}
      onFocus={() => setHasFocus(true)}
      onBlur={({ currentTarget, relatedTarget }) => {
        if (currentTarget.contains(relatedTarget)) return;
        setHasFocus(false);
        close();
      }}
    >
      <Combobox<SearchSelection> {...search.comboboxProps} open={isConnected} onValueChange={pick}>
        <ComboboxPrimitive.InputGroup
          // Input and clear addon fit inside the border: one line stands as tall as the h-10 buttons beside it
          render={
            <InputGroup
              className={cn(
                'absolute inset-x-0 top-0 h-auto min-h-10 flex-col items-stretch',
                isConnected ? connectedClass : 'more-contrast:border-(--edge-raised) border-transparent',
              )}
            />
          }
          onClick={({ target }) => {
            if (!(target instanceof Element) || target.closest('button, [data-slot=chip], [data-slot=combobox-list]')) return;
            setPickingKey(null);
            setIsOpen(true);
          }}
        >
          <div className="flex items-start">
            <InputGroupAddon className="h-9.5 pl-[calc(1rem-1px)]">
              <SearchSpinner hasSearch={hasSearch} isSearching={isSearching} />
            </InputGroupAddon>

            {/* Each line as tall as the input: the icon and the X keep the first line */}
            <div
              ref={rowRef}
              className="flex min-w-0 grow items-center gap-x-1 not-in-data-in-use:overflow-hidden in-data-in-use:flex-wrap *:data-[slot=chip]:my-1.75"
            >
              {chips.map((chip, index) => (
                <FilterChip
                  key={chip.key}
                  chip={chip}
                  isPicking={chip.key === pickingKey}
                  onPress={hasAlternatives(chip) ? () => pressFilterChip(chip) : undefined}
                  className={cn('shrink-0', hiddenClass(index))}
                />
              ))}
              {words.map((text, index) => (
                <WordChip
                  key={text}
                  text={text}
                  look={syntax?.describe(text)}
                  onPress={() => search.pressWord(text)}
                  onRemove={() => search.removeWord(text)}
                  className={cn('shrink-0', hiddenClass(chips.length + index))}
                />
              ))}
              {moreCount > 0 && <MoreChipsButton count={moreCount} onPress={() => inputRef.current?.focus()} />}

              <ComboboxPrimitive.Input
                ref={inputRef}
                render={<InputGroupInput className="h-9.5 min-w-0 pl-0! in-data-in-use:min-w-12 [&::-webkit-search-cancel-button]:hidden" />}
                type="search"
                id={id}
                name={name}
                placeholder={hasChips ? undefined : label}
                aria-label={label}
                // Base UI reports an inline list as always expanded
                aria-expanded={isConnected}
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                {...skipPasswordManagers}
                onFocus={() => setIsOpen(true)}
                // Fires for typing alone: a pick writes the input's value without a change event
                onChange={() => setIsOpen(true)}
                onKeyDown={handleKeyDown}
              />
            </div>

            <InputGroupAddon className="h-9.5 gap-0.5 py-0 pr-1.5 has-[>button]:mr-0" align="inline-end">
              {wide && (
                <span role="status" className="text-muted-foreground mr-1 text-sm font-normal whitespace-nowrap tabular-nums">
                  {resultCount && countText(t, resultCount)}
                </span>
              )}
              <SearchClearButton
                aria-label={hasSearch ? t('c:clear_resource', { resource: t('c:search') }) : t('c:close')}
                // Below `lg` the line under a table bar offers the clear at rest; the options cover that line in use
                className={cn(!wide && 'max-lg:not-in-data-in-use:hidden', !hasSearch && !isInUse && 'invisible')}
                onClick={clearOrClose}
              />
            </InputGroupAddon>
          </div>

          {isConnected && (
            <ComboboxList className="max-h-[min(24rem,60dvh)] border-t p-0 [--search-icon-start:1rem]">
              {typingWord && noteRow}
              <SearchOptionsList
                {...{ pickingChip, pickingGroup, typingWord, groups, recents, hasChips, fold }}
                headingsBeside={wide}
                // A count in the field is already in view above the rows
                resultCount={wide ? undefined : resultCount}
                isResultPending={isSearching || search.isPending}
              />
              {!typingWord && noteRow}
            </ComboboxList>
          )}
        </ComboboxPrimitive.InputGroup>
      </Combobox>
    </div>
  );
}
