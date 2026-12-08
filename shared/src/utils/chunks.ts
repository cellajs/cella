/**
 * Splits items into runs of `size` in their order, the last run holding what is left; no run for no items.
 * @param size A positive whole number.
 */
export const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
