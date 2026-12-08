import type { CatchUpMyStreamData } from 'sdk';
import type { ProductEntityType } from 'shared';
import { z } from 'zod';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';
import { cacheWriteKvStorage } from '~/query/idb-kv-storage';

interface OrgSyncState {
  /** Cursors by product type. */
  seqs: Record<string, number>;
  /** Versions of the organization's versioned signals by type; absent in a store an older bundle persisted. */
  signals?: Record<string, number>;
}

type CatchupView = NonNullable<CatchUpMyStreamData['body']['views']>[number];

interface SyncStoreState {
  /** Generation of the server's sync books this client's cursors belong to; null before the first catchup. */
  generation: number | null;
  /** When this device last processed a catchup, on its own clock in epoch ms; null before the first. */
  caughtUpAt: number | null;
  /** When the synced cache refetches after a start over, in epoch ms on this device's clock; null when none is due. */
  refetchDueAt: number | null;
  orgs: Record<string, OrgSyncState>;

  /**
   * A changed generation means corrected or rebuilt books, signal counts included: cursors and signal versions reset.
   * @returns true when the cursors were reset: never for the first generation a client takes.
   */
  adoptGeneration: (generation: number, spreadWindowMs: number) => boolean;
  /** Starts over after `awayMs` without a catchup: the server may have removed tombstones this device never read. */
  startOverIfAway: (awayMs: number) => boolean;
  markCaughtUp: () => void;
  markRefetched: () => void;
  /** Creates the org entry the next catchup declares views for. */
  trackOrg: (organizationId: string) => void;
  /** Orgs are pruned only here; each stored org costs a view per entity type in every catchup body. */
  removeOrg: (organizationId: string) => void;
  moveCursor: (organizationId: string, entityType: ProductEntityType, seq: number) => void;
  getCursor: (organizationId: string, entityType: ProductEntityType) => number;
  setSignalVersion: (organizationId: string, type: string, version: number) => void;
  getSignalVersion: (organizationId: string, type: string) => number;
  /**
   * Takes only the next version whose live handlers ran, which the next catchup skips; a gap leaves the run to catchup.
   * An older catchup answer may set the version back: the signal then runs at most twice more, and is never lost.
   */
  noteHeardSignal: (organizationId: string, type: string, version: number) => void;
  getCatchupViews: (entityTypes: readonly ProductEntityType[]) => CatchupView[];
  reset: () => void;
}

const initStore: Pick<SyncStoreState, 'generation' | 'caughtUpAt' | 'refetchDueAt' | 'orgs'> = {
  generation: null,
  caughtUpAt: null,
  refetchDueAt: null,
  orgs: {},
};

const numbersByName = z.record(z.string(), z.number());
/**
 * What version 1 stored, less its cursor per channel. Version 1 moved an organization's cursors by the rules this
 * version moves them by: the next catchup reads on from them.
 */
const versionOneSchema = z.object({
  generation: z.number().nullable(),
  caughtUpAt: z.number().nullable(),
  refetchDueAt: z.number().nullable(),
  orgs: z.record(z.string(), z.object({ seqs: numbersByName, signals: numbersByName.optional() })),
});

/** Matches the cap in `streamCatchupBodySchema`: a longer body fails SDK validation, and with it the whole catchup. */
const maxCatchupViews = 256;

/**
 * Puts every cursor back at 0 and records when the synced cache refetches. Signal versions stay: across
 * an absence they only count up, so the next catchup runs only the handlers of signals sent meanwhile.
 */
function resetCursors(state: Pick<SyncStoreState, 'orgs' | 'refetchDueAt'>, refetchDueAt: number): void {
  for (const org of Object.values(state.orgs)) {
    for (const entityType of Object.keys(org.seqs)) org.seqs[entityType] = 0;
  }
  state.refetchDueAt = refetchDueAt;
}

function ensureOrg(orgs: Record<string, OrgSyncState>, organizationId: string): OrgSyncState {
  orgs[organizationId] ??= { seqs: {}, signals: {} };
  return orgs[organizationId];
}

/** This user's sync cursors, persisted: one sequence per organization and product type. */
export const syncStore = createStore<SyncStoreState>()(
  devtools(
    persist(
      immer((set, get) => ({
        ...initStore,

        adoptGeneration: (generation, spreadWindowMs) => {
          const held = get().generation;
          if (generation === held) return false;
          set((state) => {
            state.generation = generation;
            if (held === null) return;
            resetCursors(state, Date.now() + Math.random() * spreadWindowMs);
            for (const org of Object.values(state.orgs)) org.signals = {};
          });
          return held !== null;
        },
        startOverIfAway: (awayMs) => {
          const { caughtUpAt } = get();
          if (caughtUpAt === null || Date.now() - caughtUpAt <= awayMs) return false;
          // One device comes back alone, so there is no herd to spread.
          set((state) => resetCursors(state, Date.now()));
          return true;
        },
        markCaughtUp: () =>
          set((state) => {
            state.caughtUpAt = Date.now();
          }),
        markRefetched: () =>
          set((state) => {
            state.refetchDueAt = null;
          }),

        trackOrg: (organizationId) =>
          set((state) => {
            ensureOrg(state.orgs, organizationId);
          }),

        removeOrg: (organizationId) =>
          set((state) => {
            delete state.orgs[organizationId];
          }),

        moveCursor: (organizationId, entityType, seq) =>
          set((state) => {
            ensureOrg(state.orgs, organizationId).seqs[entityType] = seq;
          }),
        getCursor: (organizationId, entityType) => get().orgs[organizationId]?.seqs[entityType] ?? 0,

        setSignalVersion: (organizationId, type, version) =>
          set((state) => {
            const org = ensureOrg(state.orgs, organizationId);
            org.signals ??= {};
            org.signals[type] = version;
          }),
        getSignalVersion: (organizationId, type) => get().orgs[organizationId]?.signals?.[type] ?? 0,
        noteHeardSignal: (organizationId, type, version) =>
          set((state) => {
            const org = state.orgs[organizationId];
            if (!org || (org.signals?.[type] ?? 0) + 1 !== version) return;
            org.signals ??= {};
            org.signals[type] = version;
          }),

        getCatchupViews: (entityTypes) => {
          const views: CatchupView[] = [];
          for (const [organizationId, org] of Object.entries(get().orgs)) {
            for (const productType of entityTypes) {
              views.push({
                organizationId,
                productType,
                // 0 means no baseline: catchup stores the frontier and route loaders supply data.
                cursor: org.seqs[productType] ?? 0,
              });
            }
          }
          // A partial sync beats none: the dropped views do not advance, and org pruning keeps this unreachable.
          if (views.length > maxCatchupViews) {
            console.warn(`[SyncStore] Catchup views truncated ${views.length} → ${maxCatchupViews}; sync coverage is partial`);
            return views.slice(0, maxCatchupViews);
          }
          return views;
        },

        reset: () => set(() => initStore),
      })),
      {
        name: 'sync',
        version: 2,
        // A store that does not read as version 1 starts empty: the next catchup stores the frontiers as baselines.
        migrate: (stored) => versionOneSchema.safeParse(stored).data ?? {},
        skipHydration: true,
        // The cursors and signal versions describe the cached rows: on disk they may lag those rows, never lead them.
        storage: createJSONStorage(() => cacheWriteKvStorage('sync')),
        partialize: ({ generation, caughtUpAt, refetchDueAt, orgs }) => ({ generation, caughtUpAt, refetchDueAt, orgs }),
      },
    ),
    { name: 'SyncStore', enabled: isDebugMode },
  ),
);
