// review:unreviewed

import type { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { type KeyboardEvent, type RefObject, useRef, useState } from 'react';
import { searchComboboxProps } from '~/modules/common/search/search-options';
import type { SearchChip, SearchChipsFieldProps, SearchOptionGroup, SearchSelection } from '~/modules/common/search/types';
import { type SearchWords, useSearchWords } from '~/modules/common/search/use-search-words';
import { isComposingKey } from '~/utils/is-composing-key';

type SearchChipsOptions = Pick<SearchChipsFieldProps, 'value' | 'onSearch' | 'onReset' | 'onSearchEnd' | 'chips' | 'groups' | 'syntax'>;

type SearchComboboxProps = typeof searchComboboxProps &
  Required<Pick<ComboboxPrimitive.Root.Props<SearchSelection>, 'inline' | 'inputValue' | 'onInputValueChange' | 'onItemHighlighted'>>;

export interface SearchChips extends SearchWords {
  inputRef: RefObject<HTMLInputElement | null>;
  /** The filter chip pressed to change its value. */
  pickingKey: string | null;
  setPickingKey: (key: string | null) => void;
  pickingChip?: SearchChip;
  pickingGroup?: SearchOptionGroup;
  hasAlternatives: (chip: SearchChip) => boolean;
  hasChips: boolean;
  /** The field holds typed text or chips. */
  hasSearch: boolean;
  /** A text row commits the typed text, a recent runs, a result opens, an option applies and replaces the typed text. */
  apply: (selection: SearchSelection) => void;
  /** Moves a chip's word into the input for retyping. */
  pressWord: (word: string) => void;
  clear: () => void;
  /** Enter with no highlighted row calls `onEnter`; Backspace in an empty input takes back the last word or removes the last chip. */
  handleKeyDown: (event: KeyboardEvent<HTMLInputElement>, onEnter: () => void) => void;
  comboboxProps: SearchComboboxProps;
}

/** What every chips layout shares: the words, the filter chip pressed to change its value, picks, keys and clearing. */
export function useSearchChips({ value, onSearch, onReset, onSearchEnd, chips, groups, syntax }: SearchChipsOptions): SearchChips {
  const search = useSearchWords({ value, onSearch, split: syntax?.split });
  const inputRef = useRef<HTMLInputElement>(null);
  const highlightedRef = useRef<SearchSelection | undefined>(undefined);
  const [pickingKey, setPickingKey] = useState<string | null>(null);

  const groupOf = (chip?: SearchChip) => groups.find((group) => group.key === chip?.group);
  const pickingChip = chips.find((chip) => chip.key === pickingKey);

  // A reset or the back button can remove the chip while it is being picked
  if (pickingKey && !pickingChip) setPickingKey(null);

  const hasChips = chips.length > 0 || search.words.length > 0;

  const apply = (selection: SearchSelection) => {
    if (selection.type === 'text') search.commitTyped();
    else if (selection.type === 'recent') {
      // A pick that writes the `value` sent last changes no `value`, which would keep the field's own words
      search.takeQuery(selection.recent.text);
      selection.recent.onPick();
    } else if (selection.type === 'result') selection.onPick();
    else {
      const { group, option } = selection;
      if (group.onReplace && pickingChip?.value) group.onReplace(pickingChip.value, option.value);
      else group.onToggle(option.value);
      setPickingKey(null);
      // A suggestion replaces the word that found it
      search.abandonTyped();
    }
  };

  const pressWord = (word: string) => {
    setPickingKey(null);
    search.takeBackWord(word);
    // Within the tap: iOS opens its keyboard only for a focus inside the gesture
    inputRef.current?.focus();
  };

  const clear = () => {
    onSearchEnd?.(search.query);
    setPickingKey(null);
    search.clearWords();
    onReset();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>, onEnter: () => void) => {
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'Enter' && !highlightedRef.current) {
      event.preventDefault();
      onEnter();
    } else if (event.key === 'Backspace' && !search.typedText) {
      if (search.takeBackLastWord()) event.preventDefault();
      else chips.at(-1)?.onRemove();
    }
  };

  const comboboxProps: SearchComboboxProps = {
    ...searchComboboxProps,
    // The list renders in the field, not a popup; Base UI's Enter picks a highlighted row only while it is `open`
    inline: true,
    inputValue: search.typedText,
    onInputValueChange: (next, { reason, event }) => {
      // A pick writes the row's text into the input: only typing changes it
      if (reason !== 'input-change') return;
      search.typeInput(next, event);
      setPickingKey(null);
    },
    onItemHighlighted: (item) => {
      highlightedRef.current = item;
    },
  };

  return {
    ...search,
    inputRef,
    pickingKey,
    setPickingKey,
    pickingChip,
    pickingGroup: groupOf(pickingChip),
    hasAlternatives: (chip: SearchChip) => !!groupOf(chip)?.options.some((option) => !option.isSelected),
    hasChips,
    hasSearch: hasChips || !!search.typingWord,
    apply,
    pressWord,
    clear,
    handleKeyDown,
    comboboxProps,
  };
}
