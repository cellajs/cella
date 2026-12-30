// review:unreviewed

import { hashKey, type MutationFunctionContext } from '@tanstack/react-query';
import type { StxBase } from 'sdk';
import { batchUpdateMax } from 'shared/api-constants';
import { exceedsDeltaBound, type FieldOps, foldUpdates } from 'shared/sync/fold-updates';
import { isRecord } from 'shared/utils/as-record';
import { ApiError } from '~/lib/api';
import type { QueryOrgContext } from '~/query/types';
import { isUndecided } from '~/query/writes/mutation-retry';
import { queuedUpdateOf, type UpdateVariables } from '~/query/writes/mutation-variables';
import { reportReplacedFields } from '~/query/writes/replaced-fields';

type Row = Record<string, unknown>;

export interface QueuedUpdateItem {
  id: string;
  ops: Row;
  stx: StxBase;
}

// One row's folded edits and the queued mutation variable objects merged into them.
interface RunEntry extends FieldOps {
  id: string;
  members: object[];
}

const itemOf = ({ id, ops, fieldTimestamps }: RunEntry): QueuedUpdateItem => ({ id, ops, stx: { fieldTimestamps } });

// Pre-resolved responses for queued updates already sent as part of an earlier batch.
const handed = new WeakMap<object, { row: unknown } | { error: unknown }>();

// Updates from a failed batch whose error did not identify a specific row; retried individually.
const sendAlone = new WeakSet<object>();

export interface UpdateSenders<TOps, TRow> {
  single: (variables: UpdateVariables<TOps>) => Promise<TRow>;
  /** Batch endpoint; when omitted, queued edits per row still fold into one single-row request. */
  many?: (run: QueryOrgContext & { items: QueuedUpdateItem[] }) => Promise<{ results: TRow[]; rejectedIds: string[] }>;
  /** A further condition for `ops` to join a batch request; a description always goes alone. */
  batchable?: (ops: Row) => boolean;
}

const rejection = () => new ApiError({ status: 403, type: 'forbidden' });

/** Sends the updates queued behind this update in one request; each settles in its turn through its own callbacks. */
export async function sendQueuedUpdates<TOps, TRow extends { id: string }>(
  variables: UpdateVariables<TOps>,
  context: MutationFunctionContext,
  { single, many, batchable }: UpdateSenders<TOps, TRow>,
): Promise<TRow> {
  const result = handed.get(variables);
  if (result) {
    handed.delete(variables);
    if ('error' in result) throw result.error;
    // Cast: stored by a request sent under this mutation key, which returns `TRow`.
    return result.row as TRow;
  }

  const sendSingle = async (): Promise<TRow> => {
    const row = await single(variables);
    reportReplacedFields(variables, row);
    return row;
  };

  const joinsBatch = (ops: Row) => many !== undefined && !('description' in ops) && (batchable?.(ops) ?? true);
  const run = sendAlone.has(variables) ? [] : collectRun(variables, context, joinsBatch);
  const others = run.flatMap(({ members }) => members).filter((member) => member !== variables);
  if (others.length === 0) return sendSingle();

  const { organizationId } = variables;
  const rows = new Map<string, TRow>();
  let rejected = new Set<string>();
  try {
    if (run.length === 1 || !many) {
      // Cast: the folded ops and stx hold the fields and edit times of this row's own queued updates.
      const row = await single({ ...variables, ...itemOf(run[0]) } as UpdateVariables<TOps>);
      rows.set(row.id, row);
    } else {
      const response = await many({ organizationId, items: run.map(itemOf) });
      for (const row of response.results) rows.set(row.id, row);
      rejected = new Set(response.rejectedIds);
    }
  } catch (error) {
    // Retryable failure: rethrow so TanStack Query retries and rebuilds the run.
    if (isUndecided(error)) throw error;
    // Whole-batch 403 rejection applies to every row in the batch.
    if (run.length > 1 && error instanceof ApiError && error.status === 403) {
      for (const other of others) handed.set(other, { error });
      throw error;
    }
    // Isolate per-row validation errors by sending remaining updates individually.
    for (const other of others) sendAlone.add(other);
    return sendSingle();
  }

  for (const entry of run) {
    const row = rows.get(entry.id);
    if (row) reportReplacedFields(itemOf(entry), row);
    for (const member of entry.members) {
      if (member === variables) continue;
      if (row) handed.set(member, { row });
      else if (rejected.has(entry.id)) handed.set(member, { error: rejection() });
    }
  }

  const row = rows.get(variables.id);
  if (row) return row;
  if (rejected.has(variables.id)) throw rejection();
  return sendSingle();
}

// Collects consecutive compatible pending updates without reordering across creates or deletes.
function collectRun(
  variables: UpdateVariables<unknown>,
  { client, mutationKey }: MutationFunctionContext,
  batchable: (ops: Row) => boolean,
): RunEntry[] {
  const mutations = client.getMutationCache().getAll();
  const start = mutations.findIndex((mutation) => mutation.state.variables === variables);
  const scope = mutations[start]?.options.scope?.id;
  if (scope === undefined || !mutationKey) return [];

  const key = hashKey(mutationKey);
  const run = new Map<string, RunEntry>();
  let allBatchable = true;
  for (const mutation of mutations.slice(start)) {
    if (mutation.options.scope?.id !== scope || mutation.state.status !== 'pending') continue;
    const queued = mutation.state.variables;
    const update = queuedUpdateOf(queued);
    const sameKey = mutation.options.mutationKey !== undefined && hashKey(mutation.options.mutationKey) === key;
    if (!sameKey || !isRecord(queued) || !update || sendAlone.has(queued)) break;
    if (update.organizationId !== variables.organizationId) break;

    const entry = run.get(update.id);
    if (!entry) {
      if (run.size > 0 && (run.size === batchUpdateMax || !allBatchable || !batchable(update.ops))) break;
      allBatchable = batchable(update.ops);
      run.set(update.id, { id: update.id, ops: update.ops, fieldTimestamps: update.fieldTimestamps, members: [queued] });
      continue;
    }

    const folded = foldUpdates(entry, update);
    const fits = !exceedsDeltaBound(folded.ops) && (run.size === 1 || batchable(folded.ops));
    if (!fits) break;
    allBatchable = allBatchable && batchable(folded.ops);
    run.set(update.id, { id: update.id, ...folded, members: [...entry.members, queued] });
  }
  return [...run.values()];
}
