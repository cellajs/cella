// review status:unreviewed

import { getLocalUserDb, subscribeLocalUserChange, type YDocKey } from '~/query/local-user-db';

/**
 * A message between one user's tabs, carrying `generation`: a tab never merges another generation's edits.
 * `rowId` is null when the sender failed to store `update`; peers answer a `hello` with what its `vector` lacks.
 */
export type TabMessage =
  | { kind: 'update'; key: string; generation: string; update: Uint8Array; rowId: number | null }
  | { kind: 'hello'; key: string; generation: string; vector: Uint8Array };

export const yDocKeyString = (key: YDocKey) => `${key.entityType}:${key.entityId}`;

/** Bump when `TabMessage` changes shape: a tab on an older build must never read a message it cannot parse. */
const tabMessageVersion = 1;

const handlers = new Set<(message: TabMessage) => void>();
let channel: BroadcastChannel | null = null;

/** The bound user's BroadcastChannel, opened on first use; null while signed out. */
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

// Another user's edits must never reach this tab, nor this tab's reach theirs.
subscribeLocalUserChange(() => {
  closeChannel();
  if (handlers.size > 0) currentChannel();
});

export const postTabMessage = (message: TabMessage): void => currentChannel()?.postMessage(message);

/** Calls `handler` for each message another tab sends; returns the unsubscribe. */
export function onTabMessage(handler: (message: TabMessage) => void): () => void {
  handlers.add(handler);
  currentChannel();
  return () => {
    handlers.delete(handler);
    if (handlers.size === 0) closeChannel();
  };
}
