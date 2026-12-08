import { onlineManager, type QueryClient } from '@tanstack/react-query';
import type { StxBase } from 'sdk';
import { isArrayDelta, mergeArrayDeltas } from '~/query/offline/array-delta';
import { isQueued, isUnsent } from '~/query/offline/mutation-queue';
import { createRowsOf, queuedUpdateOf } from '~/query/offline/mutation-variables';

/** Online, every intent stays a separate scope-serialized request for backend idempotency and LWW. */
const canCoalesce = (): boolean => !onlineManager.isOnline();

function mergeOps<TOps extends object>(older: Record<string, unknown>, newer: TOps): Record<string, unknown> & TOps {
  const merged = { ...older, ...newer };
  for (const [key, value] of Object.entries(newer)) {
    const existing = older[key];
    if (isArrayDelta(value) && isArrayDelta(existing)) Object.assign(merged, { [key]: mergeArrayDeltas(existing, value) });
  }
  return merged;
}

type SquashedUpdate<TOps extends object> = { ops: TOps; stx: StxBase };

/** Merge queued offline entity updates while preserving inherited LWW timestamps and AWSet intent. */
export function squashPendingMutation<TOps extends object>(
  queryClient: QueryClient,
  mutationKey: readonly unknown[],
  entityId: string,
  newOps: TOps,
  newStx: StxBase,
): SquashedUpdate<TOps> {
  if (!canCoalesce()) return { ops: newOps, stx: newStx };

  const mutationCache = queryClient.getMutationCache();

  // Accumulate oldest-first so newer queued edits win, then the incoming edit wins over all.
  let mergedOps: Record<string, unknown> = {};
  let inheritedTimestamps: Record<string, string> = {};

  for (const mutation of mutationCache.findAll({ mutationKey, predicate: isQueued })) {
    const queued = queuedUpdateOf(mutation.state.variables);
    if (queued?.id !== entityId) continue;

    mergedOps = mergeOps(mergedOps, queued.ops);
    inheritedTimestamps = { ...inheritedTimestamps, ...queued.fieldTimestamps };
    mutationCache.remove(mutation);
  }

  const ops = mergeOps(mergedOps, newOps);
  const stx: StxBase = { ...newStx, fieldTimestamps: { ...inheritedTimestamps, ...newStx.fieldTimestamps } };

  return { ops, stx };
}

/** Cancels deleted rows' unsent creates: those deletes stay cache-only; any other delete is sent after its create. */
export function removePausedCreates(queryClient: QueryClient, createMutationKey: readonly unknown[], ids: string[]): string[] {
  if (!canCoalesce()) return [];

  const idSet = new Set(ids);
  const cancelled: string[] = [];
  const mutationCache = queryClient.getMutationCache();

  for (const mutation of mutationCache.findAll({ mutationKey: createMutationKey, predicate: isUnsent })) {
    const { variables } = mutation.state;
    const rows = createRowsOf(variables);
    const kept = rows.filter((row) => !(typeof row.id === 'string' && idSet.has(row.id)));
    if (kept.length === rows.length) continue;

    for (const row of rows) if (!kept.includes(row) && typeof row.id === 'string') cancelled.push(row.id);
    if (kept.length === 0) mutationCache.remove(mutation);
    else if (typeof variables === 'object' && variables) Object.assign(variables, { data: kept });
  }

  return cancelled;
}

/**
 * A relative array delta stays an update: a create carries full arrays.
 * @param creatableKeys - The create item schema's keys; an edit of other keys stays an update: a create drops them.
 */
export function squashIntoPendingCreate<TOps extends object>(
  queryClient: QueryClient,
  createMutationKey: readonly unknown[],
  entityId: string,
  ops: TOps,
  creatableKeys: readonly string[],
): boolean {
  if (!canCoalesce()) return false;
  if (Object.values(ops).some(isArrayDelta)) return false;
  if (Object.keys(ops).some((key) => !creatableKeys.includes(key))) return false;

  for (const mutation of queryClient.getMutationCache().findAll({ mutationKey: createMutationKey, predicate: isUnsent })) {
    const target = createRowsOf(mutation.state.variables).find((row) => row.id === entityId);
    if (!target) continue;

    Object.assign(target, ops);
    return true;
  }

  return false;
}
