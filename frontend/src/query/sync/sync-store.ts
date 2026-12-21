// review:unreviewed

import type { CatchUpMyStreamData } from 'sdk';
import type { ProductEntityType } from 'shared';
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';

/** One product type of one organization: what catchup asks about, and what one range fetch covers. */
export interface Lane {
  organizationId: string;
  productType: ProductEntityType;
}

interface OrgCheckpoint {
  /** Per product type, the sequence value the cached queries are complete to; absent until a catchup gives a start. */
  cursors: Partial<Record<ProductEntityType, number>>;
  /** Counters of the organization's counted signals whose handlers ran on this cache, by type. */
  signals: Record<string, number>;
  /** The user's roles the cached queries were read under, as sorted `channelId:role`; absent until a catchup notes them. */
  roles?: string[];
}

/**
 * What the cached rows are complete to. The persister stores it with them and hands both back together.
 * A change of its shape raises `clientCacheVersion`: nothing checks a stored one.
 */
export interface SyncCheckpoint {
  /** Generation of the server's sync books the cursors belong to; null before the first catchup. */
  generation: number | null;
  /** When this device last processed a catchup, on its own clock in epoch ms; null before the first. */
  caughtUpAt: number | null;
  /** The organizations the next catchup asks about; each costs a lane per product type. */
  orgs: Record<string, OrgCheckpoint>;
}

const emptyCheckpoint: SyncCheckpoint = { generation: null, caughtUpAt: null, orgs: {} };

/** The checkpoint is changed through the functions below, and its cursors by `sync-cursor.ts` alone. */
export const syncStore = createStore<SyncCheckpoint>()(devtools(() => emptyCheckpoint, { name: 'SyncStore', enabled: isDebugMode }));

export const cursorOf = ({ organizationId, productType }: Lane): number | undefined =>
  syncStore.getState().orgs[organizationId]?.cursors[productType];

function updateOrg(organizationId: string, change: (org: OrgCheckpoint) => Partial<OrgCheckpoint>): void {
  syncStore.setState(({ orgs }) => {
    const org = orgs[organizationId] ?? { cursors: {}, signals: {} };
    return { orgs: { ...orgs, [organizationId]: { ...org, ...change(org) } } };
  });
}

export const setCursor = ({ organizationId, productType }: Lane, cursor: number): void =>
  updateOrg(organizationId, ({ cursors }) => ({ cursors: { ...cursors, [productType]: cursor } }));

/** Keeps the checkpoint of these organizations alone, with an empty one for each that is new. */
export function keepOrgs(organizationIds: Set<string>): void {
  const { orgs } = syncStore.getState();
  if (Object.keys(orgs).length === organizationIds.size && [...organizationIds].every((id) => orgs[id])) return;
  syncStore.setState({ orgs: Object.fromEntries([...organizationIds].map((id) => [id, orgs[id] ?? { cursors: {}, signals: {} }])) });
}

export const signalCounterOf = (organizationId: string, type: string): number => syncStore.getState().orgs[organizationId]?.signals[type] ?? 0;

export const setSignalCounter = (organizationId: string, type: string, counter: number): void =>
  updateOrg(organizationId, ({ signals }) => ({ signals: { ...signals, [type]: counter } }));

export const setRoles = (organizationId: string, roles: string[]): void => updateOrg(organizationId, () => ({ roles }));

/**
 * Takes only the next counter whose live handlers ran, which the next catchup skips; a gap leaves the run to catchup.
 * An older catchup answer may set the counter back: the signal then runs at most twice more, and is never lost.
 */
export function recordProcessedSignal(organizationId: string, type: string, counter: number): void {
  if (syncStore.getState().orgs[organizationId] && signalCounterOf(organizationId, type) + 1 === counter)
    setSignalCounter(organizationId, type, counter);
}

type CatchupLane = NonNullable<CatchUpMyStreamData['body']['lanes']>[number];

/** Matches the cap in `streamCatchupBodySchema`: a longer body fails SDK validation, and with it the whole catchup. */
const maxCatchupLanes = 256;

export function catchupLanes(productTypes: readonly ProductEntityType[]): CatchupLane[] {
  const lanes = Object.keys(syncStore.getState().orgs).flatMap((organizationId) =>
    // 0 tells the server there is no start yet.
    productTypes.map((productType) => ({ organizationId, productType, cursor: cursorOf({ organizationId, productType }) ?? 0 })),
  );
  // A partial sync beats none: the dropped lanes do not advance, and org pruning keeps this unreachable.
  if (lanes.length > maxCatchupLanes) {
    console.warn(`[SyncStore] Catchup lanes truncated ${lanes.length} → ${maxCatchupLanes}; sync coverage is partial`);
  }
  return lanes.slice(0, maxCatchupLanes);
}

/**
 * Takes the checkpoint the restored rows were stored with.
 * @returns false when this page has a checkpoint of its own already, which says nothing of those rows.
 */
export function restoreSyncCheckpoint(stored: SyncCheckpoint | undefined): boolean {
  if (!stored || syncStore.getState() !== emptyCheckpoint) return false;
  syncStore.setState(stored, true);
  return true;
}

export const resetSyncCheckpoint = (): void => syncStore.setState(emptyCheckpoint, true);
