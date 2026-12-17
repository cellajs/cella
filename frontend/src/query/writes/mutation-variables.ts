// review:unreviewed

import type { StxBase } from 'sdk';
import { stxSchema } from 'shared/sync/stx';
import { isRecord } from 'shared/utils/as-record';
import type { DehydratedMutation, QueryOrgContext } from '~/query/types';

/** A create of one or more rows, each under the id the client gave it. */
export interface CreateVariables<TRow> extends QueryOrgContext {
  data: TRow[];
  stx: StxBase;
}

/** An update of one row: `ops` holds the changed fields, `stx` their HLC timestamps. */
export interface UpdateVariables<TOps> extends QueryOrgContext {
  id: string;
  ops: TOps;
  stx: StxBase;
}

/** A delete of rows, each as the cache held it, so a refusal can put it back. */
export interface DeleteVariables<TRow> extends QueryOrgContext {
  rows: TRow[];
  stx: StxBase;
}

type Row = Record<string, unknown>;

const rowsIn = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** The rows of a queued create. */
export const createRowsOf = (variables: unknown): Row[] => (isRecord(variables) ? rowsIn(variables.data) : []);

interface QueuedUpdate extends Partial<QueryOrgContext> {
  id: string;
  ops: Row;
  stx: Row;
  fieldTimestamps: Record<string, string>;
}

const stringOrUndefined = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** Null for variables that are not an update of one row. */
export function queuedUpdateOf(variables: unknown): QueuedUpdate | null {
  if (!isRecord(variables) || typeof variables.id !== 'string') return null;
  const stx = isRecord(variables.stx) ? variables.stx : {};
  const fieldTimestamps = stxSchema.safeParse(stx).data?.fieldTimestamps ?? {};
  return {
    tenantId: stringOrUndefined(variables.tenantId),
    organizationId: stringOrUndefined(variables.organizationId),
    id: variables.id,
    ops: isRecord(variables.ops) ? variables.ops : {},
    stx,
    fieldTimestamps,
  };
}

const idsIn = (rows: Row[]): string[] => rows.flatMap((row) => (typeof row.id === 'string' ? [row.id] : []));

export function rowIdsOf(variables: unknown): string[] {
  if (!isRecord(variables)) return [];
  return idsIn([variables, ...rowsIn(variables.data), ...rowsIn(variables.rows)]);
}

export const deletedIdsOf = (variables: unknown): string[] => (isRecord(variables) ? idsIn(rowsIn(variables.rows)) : []);

/** Rewrites variables an older release queued into the shape the mutation reads now; null when it cannot. */
type VariablesUpgrade = (variables: unknown, fromVersion: number) => unknown;

const versions = new Map<string, { version: number; upgrade: VariablesUpgrade }>();
const versionKey = (mutationKey: unknown) => JSON.stringify(mutationKey);

/** Call it beside the mutation defaults, before the restore: a later call misses the mutations already restored. */
export function registerVariablesVersion(mutationKey: readonly unknown[], version: number, upgrade: VariablesUpgrade): void {
  versions.set(versionKey(mutationKey), { version, upgrade });
}

const variablesVersionOf = (mutationKey: unknown): number => versions.get(versionKey(mutationKey))?.version ?? 1;

/** Whether a newer release queued the mutation in a shape this one cannot read, as after a rollback. */
export const isFromNewerRelease = ({ mutationKey, meta }: DehydratedMutation): boolean =>
  (meta?.variablesVersion ?? 1) > variablesVersionOf(mutationKey);

const stamped = (mutation: DehydratedMutation, variablesVersion: number): DehydratedMutation => ({
  ...mutation,
  meta: { ...mutation.meta, variablesVersion },
});

/** Stamps a queued mutation this release issued with its key's current version for the persister; one from a restore keeps the stamp of the shape it holds. */
export const withVariablesVersion = (mutation: DehydratedMutation): DehydratedMutation =>
  mutation.meta?.variablesVersion === undefined ? stamped(mutation, variablesVersionOf(mutation.mutationKey)) : mutation;

/** Only a sync write carries an stx: the server arbitrates the write when it is sent again. */
export const hasStx = (variables: unknown): boolean => isRecord(variables) && isRecord(variables.stx);

/** Reads the `replayed` stx flag, which the query client sets when the mutation pauses. */
export const isReplayed = (variables: unknown): boolean => isRecord(variables) && isRecord(variables.stx) && variables.stx.replayed === true;

/**
 * Brings one mutation of a restored queue to the shape this release reads, before it is hydrated. One the upgrade does not know or throws
 * on, and one a newer release stored, is left out: replayed as it is, its `mutationFn` would misread it.
 * @returns The mutation to hydrate, carrying the stamp of its shape, or null when it is left out.
 */
export function upgradePersistedMutation(mutation: DehydratedMutation): DehydratedMutation | null {
  const stored = mutation.meta?.variablesVersion ?? 1;
  const registered = versions.get(versionKey(mutation.mutationKey));
  if (!registered || stored === registered.version) return stamped(mutation, stored);

  const { variables } = mutation.state;
  let upgraded: unknown = null;
  if (stored < registered.version) {
    try {
      upgraded = registered.upgrade(variables, stored) ?? null;
    } catch {
      upgraded = null;
    }
  }
  if (upgraded !== null) return { ...stamped(mutation, registered.version), state: { ...mutation.state, variables: upgraded } };

  console.warn(
    `[MutationVariables] Left out a queued ${String(mutation.mutationKey)} stored at variables version ${stored}: version ${registered.version} cannot read it`,
  );
  return null;
}
