// review:unreviewed

import { getLocalUserDb, subscribeLocalUserChange, type YDocKey } from '~/query/local-user-db';

/**
 * Cross-tab Yjs sync message scoped by `seedId`.
 * `rowId` is null when the sender failed to persist `update`; peers respond to `hello` with missing updates.
 */
export type TabMessage =
  | { type: 'update'; key: string; seedId: string; update: Uint8Array; rowId: number | null }
  | { type: 'hello'; key: string; seedId: string; vector: Uint8Array };

export const yDocKeyString = (key: YDocKey) => `${key.entityType}:${key.entityId}`;

// Increment on breaking `TabMessage` shape changes to isolate older browser tabs.
const tabMessageVersion = 2;

const handlers = new Set<(message: TabMessage) => void>();
let channel: BroadcastChannel | null = null;

// Lazily opens the user-scoped BroadcastChannel; null while signed out.
function currentChannel(): BroadcastChannel | null {
  const name = getLocalUserDb()?.name;
  if (!name || typeof BroadcastChannel === 'undefined') {
    closeChannel();
    return null;
  }
  const channelName = `${name}:ydoc-tabs:${tabMessageVersion}`;
  if (channel?.name === channelName) return channel;
  closeChannel();
  channel = new BroadcastChannel(channelName);
  channel.onmessage = (event: MessageEvent<TabMessage>) => {
    for (const handler of handlers) handler(event.data);
  };
  return channel;
}

function closeChannel() {
  channel?.close();
  channel = null;
}

// Re-scope the BroadcastChannel on user change to isolate edits across accounts.
subscribeLocalUserChange(() => {
  closeChannel();
  if (handlers.size > 0) currentChannel();
});

export const postTabMessage = (message: TabMessage): void => currentChannel()?.postMessage(message);

/** Subscribes to cross-tab Yjs messages; returns an unsubscribe callback. */
export function onTabMessage(handler: (message: TabMessage) => void): () => void {
  handlers.add(handler);
  currentChannel();
  return () => {
    handlers.delete(handler);
    if (handlers.size === 0) closeChannel();
  };
}
