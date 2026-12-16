// review:unreviewed

import type { CatchUpMyStreamData } from 'sdk';
import type { ProductEntityType } from 'shared';
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';

/** One product type of one organization: what catchup asks about, and what one range read covers. */
export interface View {
  organizationId: string;
  productType: ProductEntityType;
}

interface OrgRecord {
  /** Per product type, the sequence value the cached queries are complete to; absent until a catchup gives a start. */
  cursors: Partial<Record<ProductEntityType, number>>;
  /** Versions of the organization's versioned signals whose handlers ran on this cache, by type. */
  signals: Record<string, number>;
  /** The user's roles the cached queries were read under, as sorted `channelId:role`; absent until a catchup notes them. */
  roles?: string[];
}

/**
 * What the cached rows are complete to. The persister stores it with them and hands both back together.
 * A change of its shape raises `clientCacheVersion`: nothing checks a stored one.
 */
export interface SyncRecord {
  /** Generation of the server's sync books the cursors belong to; null before the first catchup. */
  generation: number | null;
  /** When this device last processed a catchup, on its own clock in epoch ms; null before the first. */
  caughtUpAt: number | null;
  /** The organizations the next catchup asks about; each costs a view per product type. */
  orgs: Record<string, OrgRecord>;
}

const emptyRecord: SyncRecord = { generation: null, caughtUpAt: null, orgs: {} };

/** The record is changed through the functions below, and its cursors by `sync-cursor.ts` alone. */
export const syncStore = createStore<SyncRecord>()(devtools(() => emptyRecord, { name: 'SyncStore', enabled: isDebugMode }));

export const cursorOf = ({ organizationId, productType }: View): number | undefined =>
  syncStore.getState().orgs[organizationId]?.cursors[productType];

function updateOrg(organizationId: string, change: (org: OrgRecord) => Partial<OrgRecord>): void {
  syncStore.setState(({ orgs }) => {
    const org = orgs[organizationId] ?? { cursors: {}, signals: {} };
    return { orgs: { ...orgs, [organizationId]: { ...org, ...change(org) } } };
  });
}

export const setCursor = ({ organizationId, productType }: View, cursor: number): void =>
  updateOrg(organizationId, ({ cursors }) => ({ cursors: { ...cursors, [productType]: cursor } }));

/** Keeps the record of these organizations alone, with an empty one for each that is new. */
export function keepOrgs(organizationIds: Set<string>): void {
  const { orgs } = syncStore.getState();
  if (Object.keys(orgs).length === organizationIds.size && [...organizationIds].every((id) => orgs[id])) return;
  syncStore.setState({ orgs: Object.fromEntries([...organizationIds].map((id) => [id, orgs[id] ?? { cursors: {}, signals: {} }])) });
}

export const signalVersionOf = (organizationId: string, type: string): number => syncStore.getState().orgs[organizationId]?.signals[type] ?? 0;

export const setSignalVersion = (organizationId: string, type: string, version: number): void =>
  updateOrg(organizationId, ({ signals }) => ({ signals: { ...signals, [type]: version } }));

export const setRoles = (organizationId: string, roles: string[]): void => updateOrg(organizationId, () => ({ roles }));

/**
 * Takes only the next version whose live handlers ran, which the next catchup skips; a gap leaves the run to catchup.
 * An older catchup answer may set the version back: the signal then runs at most twice more, and is never lost.
 */
export function noteHeardSignal(organizationId: string, type: string, version: number): void {
  if (syncStore.getState().orgs[organizationId] && signalVersionOf(organizationId, type) + 1 === version)
    setSignalVersion(organizationId, type, version);
}

type CatchupView = NonNullable<CatchUpMyStreamData['body']['views']>[number];

/** Matches the cap in `streamCatchupBodySchema`: a longer body fails SDK validation, and with it the whole catchup. */
const maxCatchupViews = 256;

export function catchupViews(productTypes: readonly ProductEntityType[]): CatchupView[] {
  const views = Object.keys(syncStore.getState().orgs).flatMap((organizationId) =>
    // 0 tells the server there is no start yet.
    productTypes.map((productType) => ({ organizationId, productType, cursor: cursorOf({ organizationId, productType }) ?? 0 })),
  );
  // A partial sync beats none: the dropped views do not advance, and org pruning keeps this unreachable.
  if (views.length > maxCatchupViews) {
    console.warn(`[SyncStore] Catchup views truncated ${views.length} → ${maxCatchupViews}; sync coverage is partial`);
  }
  return views.slice(0, maxCatchupViews);
}

/**
 * Takes the record the restored rows were stored with.
 * @returns false when this page has a record of its own already, which says nothing of those rows.
 */
export function restoreSyncRecord(stored: SyncRecord | undefined): boolean {
  if (!stored || syncStore.getState() !== emptyRecord) return false;
  syncStore.setState(stored, true);
  return true;
}

export const resetSyncRecord = (): void => syncStore.setState(emptyRecord, true);
