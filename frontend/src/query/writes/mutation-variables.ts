// review:unreviewed

import type { StxBase } from 'sdk';
import { stxSchema } from 'shared/sync/stx';
import { isRecord } from 'shared/utils/as-record';
import type { DehydratedMutation, QueryOrgContext } from '~/query/types';

/** A create of one or more rows, each under the id the client gave it. */
export interface CreateVariables<TRow> extends QueryOrgContext {
  data: TRow[];
}

/** An update of one row: `ops` holds the changed fields, `stx` when each scalar one was edited. */
export interface UpdateVariables<TOps> extends QueryOrgContext {
  id: string;
  ops: TOps;
  stx: StxBase;
}

/** Delete payload carrying cached rows so their channel columns identify which lists to remove them from. */
export interface DeleteVariables<TRow> extends QueryOrgContext {
  rows: TRow[];
}

type Row = Record<string, unknown>;

const rowsIn = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** The rows of a queued create. */
export const createRowsOf = (variables: unknown): Row[] => (isRecord(variables) ? rowsIn(variables.data) : []);

interface QueuedUpdate extends Partial<QueryOrgContext> {
  id: string;
  ops: Row;
  fieldTimestamps: Record<string, number>;
}

const stringOrUndefined = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** Null for variables that are not an update of one row. */
export function queuedUpdateOf(variables: unknown): QueuedUpdate | null {
  if (!isRecord(variables) || typeof variables.id !== 'string') return null;
  return {
    organizationId: stringOrUndefined(variables.organizationId),
    id: variables.id,
    ops: isRecord(variables.ops) ? variables.ops : {},
    fieldTimestamps: stxSchema.safeParse(variables.stx).data?.fieldTimestamps ?? {},
  };
}

const idsIn = (rows: Row[]): string[] => rows.flatMap((row) => (typeof row.id === 'string' ? [row.id] : []));

export function rowIdsOf(variables: unknown): string[] {
  if (!isRecord(variables)) return [];
  return idsIn([variables, ...rowsIn(variables.data), ...rowsIn(variables.rows)]);
}

export const deletedIdsOf = (variables: unknown): string[] => (isRecord(variables) ? idsIn(rowsIn(variables.rows)) : []);

/** Rewrites the variables an older release queued into the shape the mutation reads now, tested by that shape; null when it cannot. */
type VariablesUpgrade = (variables: unknown) => unknown;

const upgrades = new Map<string, VariablesUpgrade>();

/** Runs on every restored mutation of the key. Call it beside the mutation defaults, before the restore: a later call misses the mutations already restored. */
export function registerVariablesUpgrade(mutationKey: readonly unknown[], upgrade: VariablesUpgrade): void {
  upgrades.set(JSON.stringify(mutationKey), upgrade);
}

/** An older release queued every write with ids and `millis:counter:source` strings in its `stx`; an update alone sends one, in milliseconds. */
function withCurrentStx(variables: unknown): unknown {
  if (!isRecord(variables)) return variables;
  const { stx, ...rest } = variables;
  if (!isRecord(stx) || !('ops' in rest)) return rest;
  const times = isRecord(stx.fieldTimestamps) ? Object.entries(stx.fieldTimestamps) : [];
  return { ...rest, stx: { fieldTimestamps: Object.fromEntries(times.map(([field, time]) => [field, Number.parseInt(String(time), 10)])) } };
}

/** Rewrites a stored mutation's variables into the shape this release sends; null when the upgrade of its key cannot read them. */
export function upgradePersistedMutation(mutation: DehydratedMutation): DehydratedMutation | null {
  const upgrade = upgrades.get(JSON.stringify(mutation.mutationKey));
  let variables = withCurrentStx(mutation.state.variables);
  if (upgrade) {
    try {
      variables = upgrade(variables) ?? null;
    } catch {
      variables = null;
    }
    if (variables === null) {
      console.warn(`[MutationVariables] Left out a queued ${String(mutation.mutationKey)}: its upgrade cannot read it`);
      return null;
    }
  }
  return { ...mutation, state: { ...mutation.state, variables } };
}
