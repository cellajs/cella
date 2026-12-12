// review:flipvanhaaren status:reviewed (2026-12-12, 4b6bdd2f)

/** Drops another route's params: TanStack's `stripSearchParams` strips only optional params the route declares. */
export const stripForeignParams = (...keys: string[]) => {
  return ({ search, next }: { search: Record<string, unknown>; next: (search: Record<string, unknown>) => Record<string, unknown> }) => {
    const filtered = { ...search };
    for (const key of keys) delete filtered[key];
    return next(filtered);
  };
};
