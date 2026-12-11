// review status:unreviewed

import type { SSEStreamingApi } from 'hono/streaming';
import { streamPingMs } from 'shared/sync/sync-pace';
import type { StreamSubscriber } from '#/modules/entities/helpers/send-to-stream';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import type { StreamChange, StreamErrorPayload, StreamSignal } from '#/schemas';
import { log } from '#/utils/logger';

/** One frame of the stream. */
export type StreamFrame = { event: 'change'; data: StreamChange } | { event: 'signal'; data: StreamSignal };

/** Unsent JSON bytes a stream may hold before the next frame closes the stream; the client's reconnect catches up. */
export const maxPendingStreamBytes = 64 * 1024;

/** Rows a change frame names in full: 62 rows of about 225 B make 14 KB, under a quarter of `maxPendingStreamBytes`. */
export const maxStreamChangeRows = 62;

/** Rows a frame past `maxStreamChangeRows` names by id alone, about 16 KB of UUIDs; a frame past this names none. */
export const maxStreamChangeIds = 400;

const pendingStreamBytes = new WeakMap<SSEStreamingApi, number>();

/** Aborting runs the `onAbort` cleanup, ends the response and releases every write still waiting for the client. */
function closeStalledStream(subscriberId: string, stream: SSEStreamingApi, pendingBytes: number): void {
  if (stream.aborted) return;
  log.warn('Closed a stream whose client stopped reading', { subscriberId, pendingBytes });
  streamSubscriberManager.unregister(subscriberId);
  stream.abort();
}

/**
 * Writes one frame to every subscriber side by side: a client that stopped reading holds up no other.
 * The Hono stream swallows a failed write and is then closed.
 */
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

/** The `offset` frame, once after connect and empty: the client's cue to post its catchup. */
export async function writeOffset(stream: SSEStreamingApi): Promise<void> {
  await stream.writeSSE({ event: 'offset', data: '' });
}

/** The `error` frame that tells the client why its stream ends; the caller ends the stream after it. */
export async function writeError(stream: SSEStreamingApi, payload: StreamErrorPayload): Promise<void> {
  await stream.writeSSE({ event: 'error', data: JSON.stringify(payload) });
}

/** A named event: EventSource hides comment lines, and client code tells a live stream from a dead one by its pings. */
async function writePing(stream: SSEStreamingApi, data: string): Promise<void> {
  await stream.writeSSE({ event: 'ping', data });
}

/** Pings at once and every `intervalMs` until the stream closes or aborts: a failed write never ends the loop. */
export async function keepAlive(stream: SSEStreamingApi, pingData: () => string = () => '', intervalMs = streamPingMs): Promise<void> {
  while (!stream.closed && !stream.aborted) {
    await writePing(stream, pingData());
    await stream.sleep(intervalMs);
  }
}
