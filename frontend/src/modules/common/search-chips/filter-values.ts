/** A filter's values with `value` added, or taken out when they hold it: a search option's toggle in a filter of several values. */
export const toggledValue = <T extends string>(values: readonly T[], value: T): T[] =>
  values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

/** A filter's values with `from` swapped for `to` in its place; `from` just leaves when they already hold `to`. */
export const replacedValue = <T extends string>(values: readonly T[], from: string, to: T): T[] =>
  values.includes(to) ? values.filter((entry) => entry !== from) : values.map((entry) => (entry === from ? to : entry));
