// review:unreviewed

import type { CatchUpMyStreamData } from 'sdk';
import type { ProductEntityType } from 'shared';
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';

/** Sync lane identifying one product type within one organization. */
export interface Lane {
  organizationId: string;
  productType: ProductEntityType;
}

interface OrgCheckpoint {
  /** The organization's sync counter generation these cursors belong to; absent before its first catchup. */
  generation?: number;
  /** Highest synced sequence per product type; absent before initial catchup. */
  cursors: Partial<Record<ProductEntityType, number>>;
  /** `lastMoveSeq` per product type from the last catchup that returned one; absent before the first. */
  lastMoves: Partial<Record<ProductEntityType, number>>;
  /** Durable signal counter per signal type from the last catchup. */
  signals: Record<string, number>;
  /** Sorted `channelId:role` snapshot from the last catchup. */
  roles?: string[];
}

/** Persisted sync watermark restored alongside cached queries; shape changes require bumping `clientCacheVersion`. */
export interface SyncCheckpoint {
  /** Epoch ms (local clock) of the last completed catchup; null before first catchup. */
  caughtUpAt: number | null;
  /** Tracked organizations included in catchup requests. */
  orgs: Record<string, OrgCheckpoint>;
}

const emptyCheckpoint: SyncCheckpoint = { caughtUpAt: null, orgs: {} };

const emptyOrg: OrgCheckpoint = { cursors: {}, lastMoves: {}, signals: {} };

/** Sync checkpoint store; cursors are mutated exclusively through `sync-cursor.ts`. */
export const syncStore = createStore<SyncCheckpoint>()(devtools(() => emptyCheckpoint, { name: 'SyncStore', enabled: isDebugMode }));

export const cursorOf = ({ organizationId, productType }: Lane): number | undefined =>
  syncStore.getState().orgs[organizationId]?.cursors[productType];

export const lastMoveOf = ({ organizationId, productType }: Lane): number | undefined =>
  syncStore.getState().orgs[organizationId]?.lastMoves[productType];

export const setCursor = ({ organizationId, productType }: Lane, cursor: number): void =>
  updateOrg(organizationId, ({ cursors }) => ({ cursors: { ...cursors, [productType]: cursor } }));

function updateOrg(organizationId: string, change: (org: OrgCheckpoint) => Partial<OrgCheckpoint>): void {
  syncStore.setState(({ orgs }) => {
    const org = orgs[organizationId] ?? emptyOrg;
    return { orgs: { ...orgs, [organizationId]: { ...org, ...change(org) } } };
  });
}

export const setLastMove = ({ organizationId, productType }: Lane, seq: number): void =>
  updateOrg(organizationId, ({ lastMoves }) => ({ lastMoves: { ...lastMoves, [productType]: seq } }));

export const generationOf = (organizationId: string): number | undefined => syncStore.getState().orgs[organizationId]?.generation;

export const setGeneration = (organizationId: string, generation: number): void => updateOrg(organizationId, () => ({ generation }));

/** Forgets what is synced of an organization, which stays tracked. */
export const resetOrg = (organizationId: string): void => syncStore.setState(({ orgs }) => ({ orgs: { ...orgs, [organizationId]: emptyOrg } }));

/** Retains checkpoints only for `organizationIds`, initializing empty entries for new orgs. */
export function keepOrgs(organizationIds: Set<string>): void {
  const { orgs } = syncStore.getState();
  if (Object.keys(orgs).length === organizationIds.size && [...organizationIds].every((id) => orgs[id])) return;
  syncStore.setState({ orgs: Object.fromEntries([...organizationIds].map((id) => [id, orgs[id] ?? emptyOrg])) });
}

export const signalCounterOf = (organizationId: string, type: string): number => syncStore.getState().orgs[organizationId]?.signals[type] ?? 0;

export const setSignalCounter = (organizationId: string, type: string, counter: number): void =>
  updateOrg(organizationId, ({ signals }) => ({ signals: { ...signals, [type]: counter } }));

export const setRoles = (organizationId: string, roles: string[]): void => updateOrg(organizationId, () => ({ roles }));

type CatchupLane = NonNullable<CatchUpMyStreamData['body']['lanes']>[number];

export const catchupLanes = (productTypes: readonly ProductEntityType[]): CatchupLane[] =>
  Object.keys(syncStore.getState().orgs).flatMap((organizationId) =>
    // Cursor 0 signals an uninitialized lane to the server.
    productTypes.map((productType) => ({ organizationId, productType, cursor: cursorOf({ organizationId, productType }) ?? 0 })),
  );

/** Restores a persisted checkpoint if the store is still empty; returns false if already populated. */
export function restoreSyncCheckpoint(stored: SyncCheckpoint | undefined): boolean {
  if (!stored || syncStore.getState() !== emptyCheckpoint) return false;
  syncStore.setState(stored, true);
  return true;
}

export const resetSyncCheckpoint = (): void => syncStore.setState(emptyCheckpoint, true);
