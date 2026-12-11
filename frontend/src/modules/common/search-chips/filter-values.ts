// review status:unreviewed

export const toggledValue = <T extends string>(values: readonly T[], value: T): T[] =>
  values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

export const replacedValue = <T extends string>(values: readonly T[], from: string, to: T): T[] =>
  values.includes(to) ? values.filter((entry) => entry !== from) : values.map((entry) => (entry === from ? to : entry));
