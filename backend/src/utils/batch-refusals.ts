// review:unreviewed

interface RefusalState {
  refusedIds: string[];
  refusalReasons: Record<string, string[]>;
}

/** @public */
export const createRefusalState = (): RefusalState => ({ refusedIds: [], refusalReasons: {} });

/** A reason never appears without ids: clients read the reason keys to pick their error. */
const refuseMany = (refusalState: RefusalState, ids: string[], reason: string): RefusalState => {
  if (ids.length === 0) return refusalState;
  const { refusedIds, refusalReasons } = refusalState;
  return {
    refusedIds: [...refusedIds, ...ids],
    refusalReasons: { ...refusalReasons, [reason]: [...(refusalReasons[reason] ?? []), ...ids] },
  };
};

/** Keeps the items `accepts` accepts and refuses the rest under `reason`. */
export const filterWithRefusal = <T extends { id: string }>(
  items: T[],
  accepts: (item: T) => boolean,
  reason: string,
  refusalState: RefusalState = createRefusalState(),
): { items: T[]; refusalState: RefusalState } => {
  const passed: T[] = [];
  const refusedIds: string[] = [];
  for (const item of items) {
    if (accepts(item)) passed.push(item);
    else refusedIds.push(item.id);
  }

  return { items: passed, refusalState: refuseMany(refusalState, refusedIds, reason) };
};

/**
 * Takes the first `restriction` items and refuses the rest; a restriction below zero takes none.
 * @public
 */
export const takeWithRestriction = <T extends { id: string }>(
  items: T[],
  restriction: number,
  reason: string,
  refusalState: RefusalState = createRefusalState(),
): { items: T[]; refusalState: RefusalState } => {
  const take = Math.max(0, restriction);
  const excessIds = items.slice(take).map((item) => item.id);
  return { items: items.slice(0, take), refusalState: refuseMany(refusalState, excessIds, reason) };
};
