import { hashKey, type MutationFunctionContext } from '@tanstack/react-query';
import { exceedsDeltaBound, foldUpdates } from 'shared/sync/fold-updates';
import { batchUpdateMax } from 'shared/sync/sync-pace';
import { isRecord } from 'shared/utils/as-record';
import { ApiError, gatewayStatuses, isNetworkError, isRateLimited } from '~/lib/api';
import { isReplayed, queuedUpdateOf, type UpdateVariables } from '~/query/offline/mutation-variables';
import type { QueryOrgContext } from '~/query/types';

type Row = Record<string, unknown>;

/** One update of a batch as its request carries it, read from the queued variables. */
export type QueuedUpdateItem = { id: string; ops: Row; stx: Row };

/** One row's part of a request: what is sent for it, and the variables of each queued update that is folded into it. */
interface RunEntry {
  item: QueuedUpdateItem;
  fieldTimestamps: Record<string, string>;
  members: object[];
}

/** The answer a request gave for an update that has not run yet, keyed on that update's variables. */
const handed = new WeakMap<object, { row: unknown } | { error: unknown }>();

/** Updates of a request that failed for a reason no row names: each is sent on its own. */
const sendAlone = new WeakSet<object>();

/** The fields of a queued update that a later update folded into its request names too, keyed on the earlier one's variables. */
const overwritten = new WeakMap<object, Set<string>>();

/** Whether a later edit of the same request named this field of a queued update: the answer then holds that edit's outcome. */
export const isOverwrittenInFold = (variables: unknown, field: string): boolean =>
  isRecord(variables) && (overwritten.get(variables)?.has(field) ?? false);

export interface UpdateSenders<TOps, TRow> {
  single: (variables: UpdateVariables<TOps>) => Promise<TRow>;
  /** The batch route; without one, each row's updates go alone, a row's replayed edits still folded into one. */
  many?: (run: QueryOrgContext & { items: QueuedUpdateItem[] }) => Promise<{ results: TRow[]; rejectedIds: string[] }>;
  /** Whether ops may go in a batch, which takes no block field; every ops may when omitted. */
  batchable?: (ops: Row) => boolean;
}

/**
 * The updates of one key queued in the scope of `variables`, from `variables` on, of one organization, as one entry
 * for each row. Another row joins while every entry has batchable ops. A later update of a row folds into its entry
 * when both are replays, which the stamps they carry decide as the two sent in turn, and the folded ops still fit a
 * request. The first pending mutation of the scope that does not fit ends the run: a run never passes a queued create
 * or delete.
 */
function collectRun<TOps>(
  variables: UpdateVariables<TOps>,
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
    if (update.tenantId !== variables.tenantId || update.organizationId !== variables.organizationId) break;

    const entry = run.get(update.id);
    if (!entry) {
      if (run.size > 0 && (run.size === batchUpdateMax || !allBatchable || !batchable(update.ops))) break;
      allBatchable = batchable(update.ops);
      const item = { id: update.id, ops: update.ops, stx: update.stx };
      run.set(update.id, { item, fieldTimestamps: update.fieldTimestamps, members: [queued] });
      continue;
    }

    if (!entry.item.stx.replayed || !isReplayed(queued)) break;
    const folded = foldUpdates({ ops: entry.item.ops, fieldTimestamps: entry.fieldTimestamps }, update);
    const fits = !exceedsDeltaBound(folded.ops) && (run.size === 1 || batchable(folded.ops));
    if (!fits) break;
    allBatchable = allBatchable && batchable(folded.ops);
    entry.item = { id: update.id, ops: folded.ops, stx: { ...update.stx, fieldTimestamps: folded.fieldTimestamps } };
    entry.fieldTimestamps = folded.fieldTimestamps;
    for (const member of entry.members) {
      const fields = overwritten.get(member) ?? new Set<string>();
      for (const field of Object.keys(update.ops)) fields.add(field);
      overwritten.set(member, fields);
    }
    entry.members.push(queued);
  }
  return [...run.values()];
}

const refusal = () => new ApiError({ status: 403, type: 'forbidden' });

/** No answer from the API, or one that asks to wait: the update retries as its options say and collects its run again. */
const mayRetry = (error: unknown): boolean =>
  isNetworkError(error) || isRateLimited(error) || (error instanceof ApiError && gatewayStatuses.has(error.status));

/**
 * A product update's `mutationFn` body: sends the update with those queued behind it in its scope as one request, a
 * row's replayed edits folded into one, and answers each of those from that request when its turn comes. Each update
 * settles through its own callbacks with its own row; one the server refused gets a 403.
 */
export async function sendQueuedUpdates<TOps, TRow extends { id: string }>(
  variables: UpdateVariables<TOps>,
  context: MutationFunctionContext,
  { single, many, batchable }: UpdateSenders<TOps, TRow>,
): Promise<TRow> {
  const answer = handed.get(variables);
  if (answer) {
    handed.delete(variables);
    if ('error' in answer) throw answer.error;
    // Cast: the request that answered it was sent under this update's key, whose module answers its own rows.
    return answer.row as TRow;
  }

  const joinsBatch = (ops: Row) => many !== undefined && (batchable?.(ops) ?? true);
  const run = sendAlone.has(variables) ? [] : collectRun(variables, context, joinsBatch);
  const others = run.flatMap(({ members }) => members).filter((member) => member !== variables);
  if (others.length === 0) return single(variables);

  const { tenantId, organizationId } = variables;
  const rows = new Map<string, TRow>();
  let rejected = new Set<string>();
  try {
    if (run.length === 1 || !many) {
      // Cast: the folded ops and stx hold the fields and stamps of this row's own queued updates.
      const row = await single({ ...variables, ...run[0].item } as UpdateVariables<TOps>);
      rows.set(row.id, row);
    } else {
      const answered = await many({ tenantId, organizationId, items: run.map(({ item }) => item) });
      for (const row of answered.results) rows.set(row.id, row);
      rejected = new Set(answered.rejectedIds);
    }
  } catch (error) {
    if (mayRetry(error)) throw error;
    // The server refused every row of a batch.
    if (run.length > 1 && error instanceof ApiError && error.status === 403) {
      for (const other of others) handed.set(other, { error });
      throw error;
    }
    // One invalid edit must not roll back the others.
    for (const other of others) sendAlone.add(other);
    return single(variables);
  }

  for (const { item, members } of run) {
    const row = rows.get(item.id);
    for (const member of members) {
      if (member === variables) continue;
      if (row) handed.set(member, { row });
      else if (rejected.has(item.id)) handed.set(member, { error: refusal() });
    }
  }

  const row = rows.get(variables.id);
  if (row) return row;
  if (rejected.has(variables.id)) throw refusal();
  return single(variables);
}
