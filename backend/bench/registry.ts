import type pg from 'pg';
import type { DB } from '#/db/create-connection';
import { benchUuidPrefix } from '#/utils/bench-identity';

export interface BenchSeedContext {
  now: string;
  pool: pg.Pool;
  db: DB;
}

export interface BenchCleanupContext {
  client: pg.PoolClient;
}

export interface TableBenchSeed {
  kind?: 'table';
  /** Table to insert into; also the seed's name for dedup and logging. */
  table: string;
  /** Columns stored as native Postgres arrays, named in snake_case. */
  pgArrayColumns?: string[];
  /** Lower orders seed first; app seeds use 100 and up, as do the core attachment and large-list seeds. */
  order: number;
  /** Group-4 UUID variant of this seed's ids, `a*` for core and `b*` for apps; cleanup deletes the rows by it. */
  idVariant?: string;
  /** Explicit cleanup WHERE clause, for rows not identified by an id variant. */
  cleanupWhere?: string;
  /** Rows to insert, whose camelCase keys must map to real snake_case columns. */
  rows: (ctx: BenchSeedContext) => Record<string, unknown>[];
}

export interface CustomBenchSeed {
  kind: 'custom';
  /** Unique seed name for dedup and logging. */
  name: string;
  /** Lower orders seed first; cleanup runs in reverse. */
  order: number;
  cleanup?: (ctx: BenchCleanupContext) => Promise<void>;
  seed?: (ctx: BenchSeedContext) => Promise<void>;
}

export type BenchSeed = TableBenchSeed | CustomBenchSeed;

const seeds: BenchSeed[] = [];

/** An RFC 4122 UUID variant group. */
const VARIANT_PATTERN = /^[89ab][0-9a-f]{3}$/;

export const getBenchSeedName = (seed: BenchSeed): string => (seed.kind === 'custom' ? seed.name : seed.table);

/** An `idVariant` becomes a uuid range: the delete uses the primary key index, which a text cast on `id` would skip. */
export const getBenchSeedCleanupWhere = (seed: TableBenchSeed): string => {
  if (seed.idVariant) {
    const prefix = `${benchUuidPrefix}${seed.idVariant}`;
    return `id BETWEEN '${prefix}-000000000000'::uuid AND '${prefix}-ffffffffffff'::uuid`;
  }
  if (seed.cleanupWhere) return seed.cleanupWhere;
  throw new Error(`Bench seed '${seed.table}' must define either 'idVariant' or 'cleanupWhere' for cleanup.`);
};

/**
 * Registers a seed once per name, and throws on a malformed or already claimed `idVariant`.
 *
 * @see seeds/README.md
 */
export const registerBenchSeed = (seed: BenchSeed): void => {
  const name = getBenchSeedName(seed);
  if (seeds.some((s) => getBenchSeedName(s) === name)) return;

  if (seed.kind !== 'custom' && seed.idVariant) {
    const variant = seed.idVariant;
    if (!VARIANT_PATTERN.test(variant)) {
      throw new Error(
        `Bench seed '${name}' has an invalid idVariant '${variant}'. Use a 4-hex-char UUID variant byte starting with 8, 9, a or b (core: a*, apps: b*).`,
      );
    }
    const clash = seeds.find((s) => s.kind !== 'custom' && s.idVariant === variant);
    if (clash) {
      throw new Error(
        `Bench seed '${name}' reuses idVariant '${variant}' already claimed by '${getBenchSeedName(clash)}'. Pick a unique variant (core: a*, apps: b*).`,
      );
    }
  }

  seeds.push(seed);
};

/** All registered seeds, sorted by seed order. */
export const getBenchSeeds = (): BenchSeed[] => [...seeds].sort((a, b) => a.order - b.order);
