import { cellReach } from '../permissions/policy-matrix.ts';
import type { PolicyCellInput } from '../permissions/types.ts';

/** Test-only policy configuration without completeness validation, and the raw engine. Not part of the public barrel. */
export { checksUnderBindings } from '../permissions/check-access.ts';
export { channelReadGrantsOf, getAllDecisions, readGrantsOf } from '../permissions/engine/check.ts';
export { configurePolicyMatrix } from '../permissions/policy-matrix.ts';

/**
 * One action's cells for a channel's roles, in declared order, moved into the order `configurePermissions` loads: on a
 * channel or `user` type each role reaches at least as far as every role after it, on a product the last role no
 * further than any other.
 */
export const inRoleOrder = (cells: readonly PolicyCellInput[], ordered: boolean): PolicyCellInput[] => {
  const widest = (high: PolicyCellInput, next: PolicyCellInput) => (cellReach(next) > cellReach(high) ? next : high);
  const narrowest = (low: PolicyCellInput, next: PolicyCellInput) => (cellReach(next) < cellReach(low) ? next : low);
  if (ordered) return cells.map((_, i) => cells.slice(i).reduce(widest));
  return cells.map((cell, i) => (i === cells.length - 1 ? cells.reduce(narrowest) : cell));
};
