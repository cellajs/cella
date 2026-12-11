// review status:unreviewed

/** Raw SQL that Drizzle Kit cannot derive from the schema diff, combined with every other block into one migration. */
export interface SideEffectBlock {
  /** Stable id such as `rls_setup`, unique across producers: the collector rejects a duplicate. */
  tag: string;
  /** Section title above the block in the combined SQL. */
  title: string;
  /**
   * Must be idempotent: a change to any block re-runs every block. An empty string emits nothing.
   * Leave out the header and the edge `--> statement-breakpoint`: the collector adds them.
   */
  sql: string;
  /** Diagnostics printed after generation. */
  notes?: string[];
}

/** Exported as `sideEffect` from `scripts/migrations/*.migration.ts`; the migration orders blocks by filename. */
export interface SideEffectProducer {
  name: string;
  /** Pure and deterministic: the same schema must give byte-identical SQL, or an unchanged run writes a new folder. */
  produce: () => SideEffectBlock | Promise<SideEffectBlock>;
}

/** Exported as `seedConfig` from `scripts/seeds/*.seed.ts`; `pnpm seed` runs seeds in filename order. */
export interface SeedScript {
  /** Unique name used as CLI target (eg `pnpm seed init`). */
  name: string;
  run: () => Promise<void>;
  /** Allows this seed to run in production. Defaults to false. */
  allowProduction?: boolean;
  /** Runs only when named (`pnpm seed <name>`), never in a full seed. */
  explicit?: boolean;
  /** Throws to refuse the database, before the run migrates it. */
  precheck?: () => void;
}
