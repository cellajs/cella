// review:unreviewed

/** Exported as `seedConfig` from `scripts/seeds/*.seed.ts`; `pnpm seed` runs seeds in filename order. */
export interface SeedScript {
  /** Unique name used as CLI target (eg `pnpm seed init`). */
  name: string;
  run: () => Promise<void>;
  /** Allows this seed to run in production. Defaults to false. */
  allowProduction?: boolean;
  /** Runs only when named (`pnpm seed <name>`), never in a full seed. */
  explicit?: boolean;
  /** Throws to reject the database, before the run migrates it. */
  precheck?: () => void;
}
