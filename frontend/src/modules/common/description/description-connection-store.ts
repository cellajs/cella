// review status:unreviewed

import { create } from 'zustand';

/** A mounted description's wait for a live editor: offline with edits that no server has yet is `offline-unsynced`. */
export type DescriptionConnection = 'connecting' | 'offline' | 'offline-unsynced';

const useDescriptionConnectionStore = create<Record<string, DescriptionConnection>>(() => ({}));

/** `null` once the description is live, has a line of its own to show, or unmounts. */
export function setDescriptionConnection(entityId: string, connection: DescriptionConnection | null) {
  useDescriptionConnectionStore.setState((state) => {
    if ((state[entityId] ?? null) === connection) return state;
    const { [entityId]: _, ...rest } = state;
    return connection ? { ...rest, [entityId]: connection } : rest;
  }, true);
}

/** The connection of the entity's mounted description, for a host that shows it itself (`connectionStatus="host"`). */
export const useDescriptionConnection = (entityId: string) => useDescriptionConnectionStore((state) => state[entityId] ?? null);
