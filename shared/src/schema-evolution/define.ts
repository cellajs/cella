import type { ChannelEntityType, ProductEntityType } from '../../types.ts';

/** Channel entities get no `ops` or `stx` normalization: their updates are patches of the sent fields. */
export type LensEntityType = ProductEntityType | ChannelEntityType;

/** Bump on an incompatible `LensDefinition` change: a shipped lens module stays frozen at the version it declares. */
export const lensFormatVersion = 1;

/** Rename a scalar field: `from` (old canonical) → `to` (new canonical). */
export type RenameDelta = { rename: { from: string; to: string } };

/**
 * `default` fills older rows: a value, or a pure `(row) => value` with no I/O and no dynamic key access.
 * Of these rules, `lens:check` refuses only `await` and a dynamic `import()` in a lens file.
 */
export type AddDelta = { add: { field: string; default: unknown } };

/** Backward migration cannot restore a dropped field's value. */
export type DropDelta = { drop: { field: string } };

/** Change a field's type; requires `custom` converters. */
export type RetypeDelta = { retype: { field: string } };

/** Rename an AWSet (array-delta) field. Behaves like `rename` for keys. */
export type SetRenameDelta = { setRename: { from: string; to: string } };

export type LensDelta = RenameDelta | AddDelta | DropDelta | RetypeDelta | SetRenameDelta;

/** Whether the lens widens the wire (`expand`) or removes the old shape (`contract`). */
export type LensPhase = 'expand' | 'contract';

/** The doba-compatible subset custom converters receive. */
export interface LensContext {
  warn: (message: string) => void;
  defaulted: (path: readonly PropertyKey[], message: string) => void;
}

/** The entity pair replaces the delta's row conversion; a split or a cross-entity move needs a one-off script. */
export interface LensCustom {
  entityForward?: (entity: Record<string, unknown>, ctx: LensContext) => Record<string, unknown>;
  entityBackward?: (entity: Record<string, unknown>, ctx: LensContext) => Record<string, unknown>;
  /** Rewrites a mutation's `ops` in `normalizeOps`; runs for a `retype` delta alone. */
  opsConvert?: (ops: Record<string, unknown>) => Record<string, unknown>;
}

export interface LensDefinition {
  /** Stable, date-prefixed, globally unique id. */
  id: string;
  /** Lens-module format version. Omit to get the current `lensFormatVersion`; frozen with the module. */
  formatVersion?: number;
  entityType: LensEntityType;
  /** Human-readable summary of the change. */
  description: string;
  phase: LensPhase;
  delta: LensDelta;
  /** For what `delta` cannot express; required for `retype`. */
  custom?: LensCustom;
  /** Silences a drop's "cannot restore" warning going backward; the dropped field stays absent either way. */
  lossyBackward?: boolean;
}

const idPattern = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;

/** Returns a frozen definition; throws on malformed input at module load. */
export function defineLens(def: LensDefinition): LensDefinition {
  if (!idPattern.test(def.id)) {
    throw new Error(`Lens id "${def.id}" must be date-prefixed kebab-case, e.g. 2026-07-01-attachment-name-to-title`);
  }
  const formatVersion = def.formatVersion ?? lensFormatVersion;
  if (!Number.isInteger(formatVersion) || formatVersion < 1 || formatVersion > lensFormatVersion) {
    throw new Error(`Lens "${def.id}" declares unsupported formatVersion ${def.formatVersion} (current: ${lensFormatVersion})`);
  }
  if ('retype' in def.delta && !def.custom?.opsConvert) {
    throw new Error(`Lens "${def.id}" uses a retype delta and must declare custom.opsConvert`);
  }
  return Object.freeze({ ...def, formatVersion });
}

/** Old to new field keys, or `null` when the delta renames nothing. */
export function deltaRenameMap(delta: LensDelta): { from: string; to: string } | null {
  if ('rename' in delta) return delta.rename;
  if ('setRename' in delta) return delta.setRename;
  return null;
}
