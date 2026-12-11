// review status:unreviewed

import { cellReach } from '../permissions/policy-matrix.ts';
import type { PolicyCellInput } from '../permissions/types.ts';

/** Kept out of the public barrel: policy configuration without completeness validation, and the raw engine. */
export { checksUnderBindings } from '../permissions/check-access.ts';
export { channelReadGrantsOf, getAllDecisions, readGrantsOf } from '../permissions/engine/check.ts';
export { configurePolicyMatrix } from '../permissions/policy-matrix.ts';

/**
 * Brings one action's cells, in the channel's declared role order, into the order `configurePermissions` loads.
 * @param ordered - True on a channel or `user` type: each role then reaches at least as far as every role after it.
 */
export const inRoleOrder = (cells: readonly PolicyCellInput[], ordered: boolean): PolicyCellInput[] => {
  const widest = (high: PolicyCellInput, next: PolicyCellInput) => (cellReach(next) > cellReach(high) ? next : high);
  const narrowest = (low: PolicyCellInput, next: PolicyCellInput) => (cellReach(next) < cellReach(low) ? next : low);
  if (ordered) return cells.map((_, i) => cells.slice(i).reduce(widest));
  return cells.map((cell, i) => (i === cells.length - 1 ? cells.reduce(narrowest) : cell));
};
