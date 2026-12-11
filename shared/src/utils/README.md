<!-- review status:unreviewed -->
# shared/src/utils

## Display order: [display-order.ts](./display-order.ts)

Fractional ordering: an item is placed between neighbors by averaging their orders. After many inserts between the same two items the float gap converges and a rebalance is needed; the helper reports that and the caller decides how to recover.

A list is ascending by default: the lowest order is at the top. A list whose top holds the highest order, such as a board column, is descending. The direction only changes whether a drop on the target's top or bottom edge goes before or after it; the math is identical.
