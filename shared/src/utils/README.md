<!-- review:unreviewed -->
# shared/src/utils

## Display order

[display-order.ts](./display-order.ts) implements fractional ordering: an item is placed between neighbors by averaging their order values. After many inserts between the same two items, the float gap converges and a rebalance is needed; the helper reports this condition and the caller decides how to recover.

Lists are ascending by default (lowest order at the top). Lists with the highest order at the top (such as board columns) are descending. Direction only changes whether dropping on a target's top or bottom edge places the item before or after it; the math is identical.
