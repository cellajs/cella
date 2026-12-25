// review:unreviewed

import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';

export interface SearchChip {
  key: string;
  /** With `value`, the filter this chip belongs to: a press offers the filter's other values, if any. */
  group?: string;
  value?: string;
  label: string;
  icon?: ReactNode;
  /** Media at the chip's start in place of `icon`, sized to the chip's height. */
  start?: ReactNode;
  onRemove: () => void;
  /** Classes for the chip, merged after its own. */
  className?: string;
}

export interface SearchOption {
  value: string;
  label: string;
  icon?: ReactNode;
  /** How many items choosing this option would show. */
  count?: number;
  isSelected: boolean;
  labelClassName?: string;
  /** Classes for the option's chip, merged after its own. */
  className?: string;
}

/** One filter of a list. Its values widen each other; different filters and the search words narrow. */
export interface SearchOptionGroup {
  key: string;
  /** Heading over the filter's values; with `isUnlabeled`, only their accessible name. */
  label: string;
  /** An empty list leaves the filter out, heading and all. */
  options: SearchOption[];
  onToggle: (value: string) => void;
  /** Swaps a selected value. Only a multi-value filter sets it: a one-value filter's toggle already swaps. */
  onReplace?: (from: string, to: string) => void;
  /** Smaller chips, for a row of many values. */
  isCompact?: boolean;
  /** The row shows each value as an avatar-sized icon; the label stays for typing, hover and assistive technology. */
  isIconOnly?: boolean;
  /** The row truncates long names; a hover shows the whole name. */
  isTruncated?: boolean;
  /** Marks the filter's values among the typed suggestions in place of the filter's name, never in its row. */
  matchIcon?: ReactNode;
  /** How many options the row shows; selected options always show, and typing finds the rest. */
  rowLimit?: number;
  /** The filter's row has no heading; the alternatives of a pressed chip still show one. */
  isUnlabeled?: boolean;
  /** Classes for each value in the row, merged last; a chosen value carries `aria-selected="true"`. */
  optionClassName?: string;
}

export interface SearchRecent {
  key: string;
  text: string;
  chips: Pick<SearchChip, 'label' | 'icon'>[];
  onPick: () => void;
  onRemove: () => void;
}

/** How a finished word's chip looks, per the list's syntax. */
export interface WordLook {
  label: string;
  /** The word excludes items; its chip is struck through and labeled excluded for assistive technology. */
  isExcluded?: boolean;
  /** After the label. A pressable end sets `pointer-events-auto`: the closed phone field passes presses through. */
  end?: ReactNode;
}

/** A list's own word syntax: how it splits the search text and shows each word. */
export interface SearchSyntax {
  /** The text's words, joined by the field with spaces; the last is the word being typed, or `''` after a separator. */
  split: (text: string) => string[];
  describe: (word: string) => WordLook;
}

export interface SearchFilters {
  groups: SearchOptionGroup[];
  chips: SearchChip[];
  recents?: SearchRecent[];
  /** Called with the search when the field closes, to remember it. */
  onSearchEnd?: (q: string) => void;
  /** Without it, words split on spaces and commas and show as typed. */
  syntax?: SearchSyntax;
  /** Folds typed words to match options and recent searches, for a search that folds more than `foldText`. */
  fold?: (text: string) => string;
}

export interface ResultCount {
  count: number;
  /** The counted noun's label, pluralized by the count. */
  resource: TKey;
}

export interface SearchChipsFieldProps extends SearchFilters {
  /** The applied search words. */
  value: string;
  /** Called after a typing pause, and at once when a chip goes; `typingWord` is the word still being typed. */
  onSearch: (value: string, typingWord: string) => void;
  /** Clears the words and every filter. */
  onReset: () => void;
  /** Accessible name, and the placeholder. */
  label: string;
  /** The phone dialog's name and placeholder; defaults to `label`. */
  dialogLabel?: string;
  name?: string;
  id?: string;
  /** For the typed word's row: the match count, or the list's total when nothing narrows it. */
  resultCount?: ResultCount;
  /** The spinner replaces the search icon. */
  isSearching?: boolean;
  /** A line with the options, such as why a search waits; with it the options open also with none to list. */
  note?: ReactNode;
  /**
   * Fills its row: the count stands at the field's end, a filter's heading beside its values, and the X shows at rest.
   * Otherwise a phone shows a search button while no chip is active, and below `lg` the X shows only in use.
   */
  wide?: boolean;
  /** Classes for the field's root. */
  className?: string;
}

export type SearchSelection =
  | { type: 'text' }
  | { type: 'option'; group: SearchOptionGroup; option: SearchOption }
  | { type: 'recent'; recent: SearchRecent }
  /** A row of a search dialog's results, such as a found person or page. */
  | { type: 'result'; onPick: () => void };
