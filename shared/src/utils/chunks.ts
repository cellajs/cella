// review status:unreviewed

/**
 * Splits items, in order, into runs of `size`, the last run holding the rest; an empty list gives no run.
 * @param size A positive whole number.
 */
export const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
