// review:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import { streamPingMs } from 'shared/sync/sync-pace';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamChange, StreamErrorPayload, StreamSignal } from '#/schemas';
import { log } from '#/utils/logger';

/** Outbound SSE stream frame. */
export type StreamFrame = { event: 'change'; data: StreamChange } | { event: 'signal'; data: StreamSignal };

/** Max buffered SSE bytes per subscriber before closing the stalled stream for client reconnect catchup. */
export const maxPendingStreamBytes = 64 * 1024;

/** Max rows serialized inline in a change frame (~14 KB, under a quarter of `maxPendingStreamBytes`). */
export const maxStreamChangeRows = 62;

/** Max row ids listed when exceeding `maxStreamChangeRows` (~16 KB); larger frames omit ids. */
export const maxStreamChangeIds = 400;

const pendingStreamBytes = new WeakMap<SSEStreamingApi, number>();

/** Unregisters and aborts a stalled stream, releasing pending writes and running `onAbort` cleanup. */
function closeStalledStream(subscriberId: string, stream: SSEStreamingApi, pendingBytes: number): void {
  if (stream.aborted) return;
  log.warn('Closed a stream whose client stopped reading', { subscriberId, pendingBytes });
  streamSubscriberManager.unregister(subscriberId);
  stream.abort();
}

/** Broadcasts a frame to all subscribers concurrently, closing any stalled subscriber without blocking others. */
export async function sendToSubscribers(subscribers: readonly StreamSubscriber[], frame: StreamFrame): Promise<void> {
  const data = JSON.stringify(frame.data);
  const bytes = Buffer.byteLength(data);
  await Promise.all(
    subscribers.map(async ({ id: subscriberId, stream }) => {
      const pending = pendingStreamBytes.get(stream) ?? 0;
      if (pending >= maxPendingStreamBytes) return closeStalledStream(subscriberId, stream, pending);
      pendingStreamBytes.set(stream, pending + bytes);
      try {
        await stream.writeSSE({ event: frame.event, data });
        log.debug('SSE frame sent', { subscriberId, event: frame.event });
      } finally {
        pendingStreamBytes.set(stream, (pendingStreamBytes.get(stream) ?? 0) - bytes);
      }
    }),
  );
}

/** Sends the initial empty `offset` frame signaling the client to start catchup. */
export async function writeOffset(stream: SSEStreamingApi): Promise<void> {
  await stream.writeSSE({ event: 'offset', data: '' });
}

/** Sends a terminal `error` frame before the caller closes the stream. */
export async function writeError(stream: SSEStreamingApi, payload: StreamErrorPayload): Promise<void> {
  await stream.writeSSE({ event: 'error', data: JSON.stringify(payload) });
}

/** Sends a named `ping` event (EventSource hides comment lines) for client liveness detection. */
async function writePing(stream: SSEStreamingApi, data: string): Promise<void> {
  await stream.writeSSE({ event: 'ping', data });
}

/** Sends an immediate ping and repeats every `intervalMs` until the stream closes or aborts. */
export async function keepAlive(stream: SSEStreamingApi, pingData: () => string = () => '', intervalMs = streamPingMs): Promise<void> {
  while (!stream.closed && !stream.aborted) {
    await writePing(stream, pingData());
    await stream.sleep(intervalMs);
  }
}
