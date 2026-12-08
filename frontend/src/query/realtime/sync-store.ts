import type { CatchUpMyStreamData } from 'sdk';
import type { ProductEntityType } from 'shared';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';
import { whenCacheWritten } from '~/query/cache-written';
import { idbKvStorage } from '~/query/idb-kv-storage';

interface OrgSyncState {
  /** Org-slot cursors by entity type. */
  seqs: Record<string, number>;
  /** Versions of the organization's versioned signals by type; absent in a store an older bundle persisted. */
  signals?: Record<string, number>;
  /** Cursors of the channels below the organization, by channel id and then entity type. */
  channels: Record<string, Record<string, number>>;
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
  setOrgSeq: (organizationId: string, entityType: ProductEntityType, seq: number) => void;
  getOrgSeq: (organizationId: string, entityType: ProductEntityType) => number;
  setSignalVersion: (organizationId: string, type: string, version: number) => void;
  getSignalVersion: (organizationId: string, type: string) => number;
  /**
   * Takes only the next version whose live handlers ran, which the next catchup skips; a gap leaves the run to catchup.
   * An older catchup answer may set the version back: the signal then runs at most twice more, and is never lost.
   */
  noteHeardSignal: (organizationId: string, type: string, version: number) => void;
  setChannelSeq: (organizationId: string, channelId: string, entityType: ProductEntityType, seq: number) => void;
  getChannelSeq: (organizationId: string, channelId: string, entityType: ProductEntityType) => number;
  /** The higher of the org cursor, which catchup moves, and the channel cursor, which stream ranges move. */
  getScopeSeq: (organizationId: string, channelId: string | null | undefined, entityType: ProductEntityType) => number;
  setScopeSeq: (organizationId: string, channelId: string | null | undefined, entityType: ProductEntityType, seq: number) => void;
  getCatchupViews: (entityTypes: readonly ProductEntityType[]) => CatchupView[];
  reset: () => void;
}

const initStore: Pick<SyncStoreState, 'generation' | 'caughtUpAt' | 'refetchDueAt' | 'orgs'> = {
  generation: null,
  caughtUpAt: null,
  refetchDueAt: null,
  orgs: {},
};

/** Matches the cap in `streamCatchupBodySchema`: a longer body fails SDK validation, and with it the whole catchup. */
const maxCatchupViews = 256;

/** Signal versions stay: they only count up across an absence, and catchup runs only the signals sent meanwhile. */
function resetCursors(state: Pick<SyncStoreState, 'orgs' | 'refetchDueAt'>, refetchDueAt: number): void {
  for (const org of Object.values(state.orgs)) {
    for (const entityType of Object.keys(org.seqs)) org.seqs[entityType] = 0;
    org.channels = {};
  }
  state.refetchDueAt = refetchDueAt;
}

function ensureOrg(orgs: Record<string, OrgSyncState>, organizationId: string): OrgSyncState {
  orgs[organizationId] ??= { seqs: {}, channels: {}, signals: {} };
  return orgs[organizationId];
}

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

        setOrgSeq: (organizationId, entityType, seq) =>
          set((state) => {
            ensureOrg(state.orgs, organizationId).seqs[entityType] = seq;
          }),
        getOrgSeq: (organizationId, entityType) => get().orgs[organizationId]?.seqs[entityType] ?? 0,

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

        // Org-homed views arrive live with channelId === organizationId: they share the org slot catchup moves.
        setChannelSeq: (organizationId, channelId, entityType, seq) =>
          set((state) => {
            const org = ensureOrg(state.orgs, organizationId);
            if (channelId === organizationId) {
              org.seqs[entityType] = seq;
              return;
            }
            org.channels[channelId] ??= {};
            org.channels[channelId][entityType] = seq;
          }),
        getChannelSeq: (organizationId, channelId, entityType) =>
          channelId === organizationId
            ? (get().orgs[organizationId]?.seqs[entityType] ?? 0)
            : (get().orgs[organizationId]?.channels[channelId]?.[entityType] ?? 0),
        getScopeSeq: (organizationId, channelId, entityType) =>
          Math.max(get().getOrgSeq(organizationId, entityType), get().getChannelSeq(organizationId, channelId ?? organizationId, entityType)),
        setScopeSeq: (organizationId, channelId, entityType, seq) =>
          get().setChannelSeq(organizationId, channelId ?? organizationId, entityType, seq),

        getCatchupViews: (entityTypes) => {
          const views: CatchupView[] = [];
          for (const [organizationId, org] of Object.entries(get().orgs)) {
            for (const productType of entityTypes) {
              views.push({
                organizationId,
                productType,
                // Only the org slot covers the whole org; 0 means no baseline, and catchup stores the frontier.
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
        // Version 1 renamed `contexts` to `channels`: older cursors are dropped, so the next catchup re-baselines
        version: 1,
        migrate: () => ({}),
        skipHydration: true,
        // The cursors and signal versions describe the cached rows: on disk they may lag those rows, never lead them.
        storage: createJSONStorage(() => idbKvStorage('sync', { writeAfter: whenCacheWritten })),
        partialize: ({ generation, caughtUpAt, refetchDueAt, orgs }) => ({ generation, caughtUpAt, refetchDueAt, orgs }),
      },
    ),
    { name: 'SyncStore', enabled: isDebugMode },
  ),
);
