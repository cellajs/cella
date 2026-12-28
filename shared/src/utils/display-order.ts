// review:reviewed

// Fractional ordering: an item goes midway between its neighbors' order values. When repeated inserts use up the gap, the caller rebalances.
// Lists are ascending by default, lowest order on top. In a descending one, such as a board column, a drop on a target's top edge takes a higher order.

/** Default gap between items when no neighbor exists. */
export const orderGap = 10;

/** Default order for the very first item in a list. */
export const defaultOrder = 1000;

/** Below this gap, midpoint averaging stops producing a distinct value. */
const minOrderGap = Number.EPSILON * 8;

interface OrderedItem {
  id: string;
  displayOrder: number;
}

/** Extends by `orderGap` at the list edges. Null means too little space: rebalance the siblings. */
export const getOrderBetween = (prev: number | undefined, next: number | undefined): number | null => {
  if (next === undefined) return prev === undefined ? defaultOrder : prev + orderGap;
  if (prev === undefined) return next - orderGap;
  if (next - prev < minOrderGap) return null;
  return (prev + next) / 2;
};

/** With `ascending` (the default) the visual top is the lowest order, descending the highest. */
export const getEdgeOrder = (existingOrders: number[], edge: 'top' | 'bottom', ascending = true): number => {
  if (existingOrders.length === 0) return defaultOrder;
  const edgeIsMin = (edge === 'top') === ascending;
  return edgeIsMin ? Math.min(...existingOrders) - orderGap : Math.max(...existingOrders) + orderGap;
};

/**
 * Order for a hide/show membership toggle with no explicit order, placed beside the active/hidden boundary.
 * Server writes and client predicts this value identically for a single menu move.
 */
export const getHideMoveOrder = (
  memberships: { channelType: string; hidden: boolean; displayOrder: number }[],
  channelType: string,
  hidden: boolean,
): number =>
  getEdgeOrder(
    memberships
      .filter((membership) => membership.channelType === channelType && membership.hidden === hidden)
      // Rounded outward so a fractional displayOrder doesn't squeeze a future insert
      .map((membership) => (hidden ? Math.floor(membership.displayOrder) : Math.ceil(membership.displayOrder))),
    hidden ? 'top' : 'bottom',
  );

/** Integer in `(prev, next)` absent from `taken` and closest to the midpoint, else the float midpoint. */
const pickCleanOrder = (prev: number, next: number, taken: Set<number>): number => {
  const midpoint = (prev + next) / 2;

  const lo = Math.floor(prev) + 1;
  const hi = Math.ceil(next) - 1;
  if (lo > hi) return midpoint;

  const start = Math.min(hi, Math.max(lo, Math.round(midpoint)));
  for (let radius = 0; radius <= hi - lo; radius++) {
    const up = start + radius;
    if (up >= lo && up <= hi && !taken.has(up)) return up;
    const down = start - radius;
    if (radius > 0 && down >= lo && down <= hi && !taken.has(down)) return down;
  }
  return midpoint;
};

/** Order for an item dropped on a target's edge; pass `ascending = false` for a descending list. */
export const getRelativeOrder = (items: OrderedItem[], targetOrder: number, sourceId: string, edge: string, ascending = true): number => {
  const goesBefore = ascending ? edge === 'top' : edge === 'bottom';

  const sourceOrder = items.find((item) => item.id === sourceId)?.displayOrder;
  const sorted = items.filter((item) => item.id !== sourceId).toSorted((a, b) => a.displayOrder - b.displayOrder);
  const taken = new Set(sorted.map((item) => item.displayOrder));

  const pastTarget = () => (goesBefore ? Math.floor(targetOrder) - orderGap : Math.ceil(targetOrder) + orderGap);

  const targetIdx = sorted.findIndex((item) => item.displayOrder === targetOrder);
  if (targetIdx === -1) {
    // Dropped on itself
    if (sourceOrder === targetOrder) return sourceOrder;
    return pastTarget();
  }

  const neighbor = sorted[goesBefore ? targetIdx - 1 : targetIdx + 1]?.displayOrder;
  const [prev, next] = goesBefore ? [neighbor, targetOrder] : [targetOrder, neighbor];

  // Dropped on its facing edge: position is unchanged, skipping a redundant write.
  const staysInPlace = sourceOrder !== undefined && (prev === undefined || prev < sourceOrder) && (next === undefined || sourceOrder < next);
  if (staysInPlace) return sourceOrder;

  if (prev === undefined || next === undefined) return pastTarget();
  if (next - prev < minOrderGap) return targetOrder + (goesBefore ? -orderGap : orderGap);
  return pickCleanOrder(prev, next, taken);
};
