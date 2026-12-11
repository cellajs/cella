// review status:unreviewed

/** Hands out each value a generator makes once, until `resetMockEnforcers`. */
interface MockUniqueEnforcer {
  /** Calls `generate` until it returns an unused value; throws after `maxRetries` repeats or `maxTime` ms. */
  enforce<T>(generate: () => T, limits?: { maxTime?: number; maxRetries?: number }): T;
}

const usedValueSets = new Set<Set<string>>();

/** An enforcer of unique mock values; `resetMockEnforcers` resets every enforcer made here. */
export const mockUniqueEnforcer = (): MockUniqueEnforcer => {
  const used = new Set<string>();
  usedValueSets.add(used);
  return {
    enforce(generate, { maxTime = 50, maxRetries = 50 } = {}) {
      const startedAt = Date.now();
      for (let retries = 0; retries <= maxRetries && Date.now() - startedAt <= maxTime; retries++) {
        const value = generate();
        const key = JSON.stringify(value);
        if (used.has(key)) continue;
        used.add(key);
        return value;
      }
      throw new Error(`No unused mock value after ${maxRetries} retries or ${maxTime} ms`);
    },
  };
};

/** Forgets the values every mock enforcer gave out. */
export const resetMockEnforcers = () => {
  for (const used of usedValueSets) used.clear();
};
