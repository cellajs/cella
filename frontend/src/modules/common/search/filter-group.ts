// review:unreviewed

import type { ReactNode } from 'react';
import type { SearchChip, SearchOption, SearchOptionGroup } from '~/modules/common/search/types';

const toggledValue = <T extends string>(values: readonly T[], value: T): T[] =>
  values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

const replacedValue = <T extends string>(values: readonly T[], from: string, to: T): T[] =>
  values.includes(to) ? values.filter((entry) => entry !== from) : values.map((entry) => (entry === from ? to : entry));

/** One value a filter offers; the chosen values mark it selected. */
interface FilterOption<V extends string> extends Omit<SearchOption, 'value' | 'isSelected'> {
  value: V;
  /** The chip's icon while the value is chosen; when absent, the chip has no icon. */
  chipIcon?: ReactNode;
}

interface FilterSource<V extends string> {
  key: string;
  label: string;
  options: FilterOption<V>[];
}

/** The caller extends the group with its extras and the chips with their looks. */
interface BuiltFilter {
  group: SearchOptionGroup;
  chips: SearchChip[];
}

const selectable = <V extends string>(options: FilterOption<V>[], isChosen: (value: V) => boolean): SearchOption[] =>
  options.map(({ chipIcon: _, ...option }) => ({ ...option, isSelected: isChosen(option.value) }));

/** The chip shows the value itself while no option matches it, e.g. before the options are read. */
const chipOf = <V extends string>(key: string, options: FilterOption<V>[], value: V, onRemove: () => void): SearchChip => {
  const option = options.find((entry) => entry.value === value);
  return { key: `${key}:${value}`, group: key, value, label: option?.label ?? value, icon: option?.chipIcon, onRemove };
};

/** A filter of one value: a pick of the chosen value clears it, a pick of another takes its place. */
export function oneValueFilter<V extends string>({
  key,
  label,
  options,
  value,
  onChange,
}: FilterSource<V> & { value: V | undefined; onChange: (value: V | undefined) => void }): BuiltFilter {
  return {
    group: {
      key,
      label,
      options: selectable(options, (candidate) => candidate === value),
      onToggle: (picked) => onChange(picked === value ? undefined : options.find((option) => option.value === picked)?.value),
    },
    chips: value ? [chipOf(key, options, value, () => onChange(undefined))] : [],
  };
}

/** A filter of several values, which widen each other. */
export function manyValuesFilter<V extends string>({
  key,
  label,
  options,
  values,
  onChange,
}: FilterSource<V> & { values: V[]; onChange: (values: V[]) => void }): BuiltFilter {
  // Sorts by the options' order, unnamed values last in their given order: equal filters make equal URLs
  const ordered = (next: V[]) => [
    ...options.flatMap((option) => (next.includes(option.value) ? [option.value] : [])),
    ...next.filter((value) => !options.some((option) => option.value === value)),
  ];
  const write = (next: V[]) => onChange(ordered(next));
  const known = (picked: string) => options.find((option) => option.value === picked)?.value ?? values.find((value) => value === picked);

  return {
    group: {
      key,
      label,
      options: selectable(options, (candidate) => values.includes(candidate)),
      onToggle: (picked) => {
        const value = known(picked);
        if (value !== undefined) write(toggledValue(values, value));
      },
      onReplace: (from, to) => {
        const value = known(to);
        if (value !== undefined) write(replacedValue(values, from, value));
      },
    },
    chips: ordered(values).map((value) => chipOf(key, options, value, () => write(values.filter((entry) => entry !== value)))),
  };
}
