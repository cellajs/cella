// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { catchUpMyStream, type StreamChange, type StreamError } from 'sdk';
import { zCatchUpMyStreamResponse, zStreamChange, zStreamError, zStreamSignal } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { embeddedSessionParam } from 'shared/embedded-session';
import { cdcAwayPing } from 'shared/sync/cdc-away-ping';
import { streamPingMs } from 'shared/sync/sync-pace';
import { parseJson } from 'shared/utils/parse-json';
import type { z } from 'zod';
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';
import { reportNetworkFailure, reportReachable } from '~/lib/connectivity';
import { embeddedSessionSecret, isEmbedded } from '~/lib/embedded-context';
import { captureHandledError } from '~/lib/monitoring';
import { getRegisteredProductEntityTypes } from '~/query/lists/entity-query-registry';
import { setSyncHealth, syncHealthSchema } from '~/query/lists/sync-stale-state';
import { subscribeLocalUserChange } from '~/query/local-user-db';
import { declareLanesFromMemberships, handleStreamCatchup } from '~/query/sync/catchup';
import { handleStreamChange } from '~/query/sync/stream-changes';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { catchupLanes } from '~/query/sync/sync-store';
import { initTabCoordinator, type LeaderMessage, onLeaderMessage, postToFollowers } from '~/query/sync/tab-coordinator';
import { isLeader, tabCoordinatorStore } from '~/query/sync/tab-coordinator-store';
import { settleWithin } from '~/utils/waits';

const streamName = 'Stream';
// EventSource cannot set custom headers; embedded frames pass the session token in query params alongside the browser key cookie.
const streamUrl = () =>
  `${appConfig.apiUrl}/me/stream${isEmbedded ? `?${new URLSearchParams({ [embeddedSessionParam]: embeddedSessionSecret() })}` : ''}`;
const initialBackoffMs = 5_000;
const maxBackoffMs = 60_000;
const backoffFactor = 2;
const reconnectJitterMs = 2_000;
// Minimum uptime before resetting reconnect backoff.
const minUptimeMs = 10_000;
const changeBufferCap = 500;
const catchupTimeoutMs = 60_000;
// Treat an open stream with no events or pings for this duration as dead.
const streamSilenceMs = 2.5 * streamPingMs;
// Server error codes that reject the session and halt automatic reconnects.
const finalStreamErrorCodes: ReadonlySet<StreamError['code']> = new Set(['unauthorized']);

type StreamStatus = 'disconnected' | 'connecting' | 'catching-up' | 'live' | 'error';

interface StreamStoreState {
  status: StreamStatus;
  setStatus: (status: StreamStatus) => void;
}

async function fetchAndProcessCatchup(signal: AbortSignal): Promise<void> {
  declareLanesFromMemberships();
  const lanes = catchupLanes(getRegisteredProductEntityTypes());
  const response = await catchUpMyStream({ body: { lanes: lanes.length > 0 ? lanes : undefined }, signal });
  signal.throwIfAborted();
  // Broadcast before local processing so followers fetch gaps in parallel.
  if (isLeader()) postToFollowers({ type: 'catchup', response });
  await handleStreamCatchup(response);
}

// Drops frames this release cannot parse (e.g., unknown product types from a newer server or leader tab).
function readFrame<T>(schema: z.ZodType<T>, value: unknown, kind: 'change' | 'signal' | 'catchup' | 'sync-health'): T | null {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  console.debug(`[${streamName}] Failed to parse ${kind}:`, result.error);
  return null;
}

/** Manages the leader tab's SSE stream, catchup lifecycle, and reconnect backoff. */
class StreamManager {
  private eventSource: EventSource | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private abortController: AbortController | null = null;
  private catchupFailureReported = false;
  // Halts automatic reconnects after a session rejection until visibility change or explicit `reconnect()`.
  private sessionRejected = false;
  private backoffMs = initialBackoffMs;
  private connectedAt: number | null = null;
  private visibilityHandler: (() => void) | null = null;
  private leaderUnsubscribe: (() => void) | null = null;
  private onlineUnsubscribe: (() => void) | null = null;
  private silenceTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastFrameAt = 0;
  // Latest CDC reachability flag from stream pings, preserved across reconnects until the next ping.
  private cdcAway = false;

  // Buffers changes during catchup (`null` when applying live, `'overflowed'` past `changeBufferCap`).
  private buffer: StreamChange[] | 'overflowed' | null = null;

  readonly store = createStore<StreamStoreState>()(
    devtools((set) => ({ status: 'disconnected', setStatus: (status) => set({ status }) }), { name: streamName, enabled: isDebugMode }),
  );

  constructor() {
    this.store.subscribe(() => this.publishSyncHealth());
    onLeaderMessage((message) => this.followLeader(message));
  }

  private isConnected(): boolean {
    return this.eventSource?.readyState === EventSource.OPEN;
  }

  /** Subscribes before catchup: a change in the registration window reaches either the snapshot or the buffer. */
  async connect() {
    // Idempotent, cleaned up in disconnect.
    this.startVisibilityReconnect();
    this.startLeaderReconnect();
    this.startOnlineReconnect();

    const { status } = this.store.getState();
    if (status === 'catching-up' || status === 'connecting' || status === 'live') return;

    if (this.sessionRejected) {
      console.debug(`[${streamName}] Session rejected, not connecting`);
      return;
    }

    this.abortController?.abort();
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    try {
      await initTabCoordinator();
    } catch (error) {
      if (!signal.aborted) this.handleCatchupFailure(error);
      return;
    }
    if (signal.aborted) return;

    if (!isLeader()) {
      console.debug(`[${streamName}] Not leader, listening to broadcasts only`);
      this.store.getState().setStatus('live');
      // The follower's own catchup reads what it missed before it listened.
      this.settleFollowerCatchup(this.boundedCatchup());
      return;
    }

    // Open the firehose first; catchup runs when the server's `offset` event arrives.
    this.connectSSE(signal);
  }

  // Processes leader broadcasts while this browser tab is a follower.
  private followLeader(message: LeaderMessage): void {
    // Followers adopt leader sync health even before connecting.
    if (message.type === 'sync-health') {
      const health = readFrame(syncHealthSchema, message.health, 'sync-health');
      if (health) setSyncHealth(health);
      return;
    }
    if (this.store.getState().status === 'disconnected') return;
    if (message.type === 'catchup') {
      const response = readFrame(zCatchUpMyStreamResponse, message.response, 'catchup');
      if (!response) return;
      this.settleFollowerCatchup(handleStreamCatchup(response));
    } else if (message.type === 'stream-change') {
      const change = readFrame(zStreamChange, message.change, 'change');
      if (change) handleStreamChange(change);
    } else {
      const frame = readFrame(zStreamSignal, message.signal, 'signal');
      if (frame) handleStreamSignal(frame);
    }
  }

  private settleFollowerCatchup(catchup: Promise<void>): void {
    const signal = this.abortController?.signal;
    catchup.then(
      () => this.forgetFailures(),
      (error) => {
        if (!signal?.aborted) this.handleCatchupFailure(error);
      },
    );
  }

  private async runCatchupCycle(signal: AbortSignal, eventSource: EventSource) {
    try {
      this.store.getState().setStatus('catching-up');

      for (let round = 0; ; round++) {
        console.debug(`[${streamName}] Fetching catchup`);
        await this.boundedCatchup();
        if (signal.aborted || this.eventSource !== eventSource) return;
        console.debug(`[${streamName}] Catchup complete`);

        if (this.buffer !== 'overflowed') break;
        if (round >= 1) throw new Error('Change buffer overflowed twice during catchup');
        // A second catchup reads after every dropped change: no dropped change is lost.
        this.buffer = [];
        console.debug(`[${streamName}] Change buffer overflowed, re-running catchup`);
      }

      // The drain is synchronous: no change interleaves, and later arrivals apply directly.
      const buffered = this.buffer ?? [];
      this.buffer = null;
      for (const change of buffered) this.applyChange(change);

      // The backoff resets only after `minUptimeMs` of uptime, in `handleStreamFailure`.
      this.catchupFailureReported = false;
      this.connectedAt = Date.now();
      this.store.getState().setStatus('live');
    } catch (error) {
      if (signal.aborted || this.eventSource !== eventSource) return;
      // Catchup failed while SSE is open: close it, the reconnect cycle re-runs both phases.
      this.closeEventSource();
      this.handleCatchupFailure(error);
    }
  }

  // Aborts and rejects catchup if it exceeds `catchupTimeoutMs`.
  private async boundedCatchup(): Promise<void> {
    const round = new AbortController();
    const catchup = fetchAndProcessCatchup(round.signal);
    if (await settleWithin(catchupTimeoutMs, catchup)) return catchup;
    round.abort();
    throw new Error(`Catchup took longer than ${catchupTimeoutMs / 1000}s`);
  }

  // Handles catchup or tab election failures; halts reconnects only on session rejection.
  private handleCatchupFailure(error: unknown) {
    console.error(`[${streamName}] Catchup failed:`, error);
    if (!this.catchupFailureReported) captureHandledError('realtime.catchup_failed', error, { stream: streamName });
    this.catchupFailureReported = true;
    this.store.getState().setStatus('error');

    if (this.isPermanentError(error)) return this.endForRejectedSession('catchup rejected');
    this.scheduleReconnect();
  }

  private applyChange(change: StreamChange) {
    // Broadcast on apply so buffered changes reach followers after catchup in leader order.
    postToFollowers({ type: 'stream-change', change });
    handleStreamChange(change);
  }

  private isPermanentError(error: unknown): boolean {
    return !!error && typeof error === 'object' && 'status' in error && (error.status === 401 || error.status === 403);
  }

  private connectSSE(signal: AbortSignal) {
    // A stream that is still open here is replaced, and its watchdog goes with it.
    this.closeEventSource();
    this.store.getState().setStatus('connecting');
    this.buffer = [];
    let catchupStarted = false;
    const eventSource = new EventSource(streamUrl(), { withCredentials: true });
    const noteActivity = () => {
      this.lastFrameAt = Date.now();
      reportReachable();
    };

    eventSource.onopen = () => {
      console.debug(`[${streamName}] SSE connected, waiting for offset...`);
    };

    eventSource.addEventListener('change', (event) => {
      noteActivity();
      try {
        const change = readFrame(zStreamChange, parseJson(event.data), 'change');
        if (!change) return;

        if (this.buffer === 'overflowed') return;
        if (this.buffer) {
          if (this.buffer.length >= changeBufferCap) this.buffer = 'overflowed';
          else this.buffer.push(change);
          return;
        }

        this.applyChange(change);
      } catch (error) {
        console.debug(`[${streamName}] Failed to parse change:`, error);
      }
    });

    // A signal is handled at once, also during catchup.
    eventSource.addEventListener('signal', (event) => {
      noteActivity();
      try {
        const frame = readFrame(zStreamSignal, parseJson(event.data), 'signal');
        if (!frame) return;
        postToFollowers({ type: 'stream-signal', signal: frame });
        handleStreamSignal(frame);
      } catch (error) {
        console.debug(`[${streamName}] Failed to parse signal:`, error);
      }
    });

    eventSource.addEventListener('offset', () => {
      noteActivity();
      console.debug(`[${streamName}] SSE offset received`);
      if (catchupStarted) return;
      catchupStarted = true;
      void this.runCatchupCycle(signal, eventSource);
    });

    // Keepalive ping also reports whether CDC is unreachable.
    eventSource.addEventListener('ping', (event) => {
      noteActivity();
      this.cdcAway = event.data === cdcAwayPing;
      this.publishSyncHealth();
    });

    // Server-sent error event with a typed payload; the bare transport Event goes to `onerror`.
    eventSource.addEventListener('error', (event) => {
      if (!(event instanceof MessageEvent) || !event.data) return;
      noteActivity();
      const body = parseJson(event.data);
      // Malformed payload, let onerror handle the eventual transport close.
      if (body === undefined) return;
      const payload = zStreamError.safeParse(body).data;
      // Any other end fails the stream as a transport error does.
      if (!payload || !finalStreamErrorCodes.has(payload.code)) {
        return this.handleStreamFailure(`Server stream error: ${payload?.code ?? event.data}`);
      }
      this.closeEventSource();
      this.store.getState().setStatus('error');
      this.endForRejectedSession(`server error: ${payload.code}`);
    });

    // A server `error` frame also reaches `onerror` after its listener ran, and a closed stream fails no more.
    eventSource.onerror = (event) => {
      if (event instanceof MessageEvent || this.eventSource !== eventSource) return;
      this.handleStreamFailure('SSE error');
    };

    this.eventSource = eventSource;
    this.lastFrameAt = Date.now();
    this.watchForSilence(eventSource, streamSilenceMs);
  }

  /** The one path for a stream that failed by a transport error or by silence. */
  private handleStreamFailure(reason: string) {
    console.debug(`[${streamName}] ${reason}`);

    const stayedUp = this.connectedAt !== null && Date.now() - this.connectedAt >= minUptimeMs;
    if (stayedUp) this.backoffMs = initialBackoffMs;
    this.connectedAt = null;

    this.store.getState().setStatus('error');
    this.closeEventSource();
    this.scheduleReconnect();
  }

  /** Fails a silent stream: a browser keeps a connection to a vanished server open and reports no error. */
  private watchForSilence(eventSource: EventSource, delayMs: number) {
    this.silenceTimeout = setTimeout(() => {
      this.silenceTimeout = null;
      if (this.eventSource !== eventSource) return;

      const remaining = this.lastFrameAt + streamSilenceMs - Date.now();
      if (remaining > 0) return this.watchForSilence(eventSource, remaining);

      // Silence can also mean a lossy link: the probe decides whether the app goes offline.
      void reportNetworkFailure();
      this.handleStreamFailure(`No event for ${streamSilenceMs / 1000}s, closing the silent stream`);
    }, delayMs);
  }

  /** The one place a stream closes, with its silence watchdog: no timer outlives a stream. */
  private closeEventSource() {
    if (this.silenceTimeout) {
      clearTimeout(this.silenceTimeout);
      this.silenceTimeout = null;
    }
    this.eventSource?.close();
    this.eventSource = null;
  }

  private endForRejectedSession(reason: string) {
    this.sessionRejected = true;
    console.warn(`[${streamName}] Session rejected, stream ended:`, reason);
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;

    const jitter = Math.random() * Math.max(reconnectJitterMs, this.backoffMs / 5);
    const delay = this.backoffMs + jitter;
    this.backoffMs = Math.min(maxBackoffMs, this.backoffMs * backoffFactor);

    console.debug(`[${streamName}] Scheduling reconnect in`, Math.round(delay / 1000), 's');
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      void this.connect();
    }, delay);
  }

  private startVisibilityReconnect() {
    if (this.visibilityHandler) return;
    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible' && isLeader() && !this.isConnected()) {
        console.debug(`[${streamName}] Tab visible, attempting reconnect...`);
        this.sessionRejected = false;
        void this.connect();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private stopVisibilityReconnect() {
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  private startLeaderReconnect() {
    if (this.leaderUnsubscribe) return;
    let wasLeader = tabCoordinatorStore.getState().isLeader;
    this.leaderUnsubscribe = tabCoordinatorStore.subscribe((state) => {
      if (state.isLeader && !wasLeader && !this.isConnected()) {
        console.debug(`[${streamName}] Became leader, reconnecting...`);
        this.reconnect();
      }
      wasLeader = state.isLeader;
    });
  }

  private stopLeaderReconnect() {
    this.leaderUnsubscribe?.();
    this.leaderUnsubscribe = null;
  }

  /** Back online: reconnect now, past the backoff, as queries and paused mutations resume. */
  private startOnlineReconnect() {
    if (this.onlineUnsubscribe) return;
    let wasOnline = onlineManager.isOnline();
    this.onlineUnsubscribe = onlineManager.subscribe((online) => {
      const cameBack = online && !wasOnline;
      wasOnline = online;
      if (cameBack && isLeader() && !this.isConnected() && !this.sessionRejected) {
        console.debug(`[${streamName}] Back online, reconnecting...`);
        this.reconnect();
      }
    });
  }

  private stopOnlineReconnect() {
    this.onlineUnsubscribe?.();
    this.onlineUnsubscribe = null;
  }

  disconnect() {
    this.stop();
  }

  /** Closes the stream and its reconnect handlers. */
  private stop() {
    this.stopVisibilityReconnect();
    this.stopLeaderReconnect();
    this.stopOnlineReconnect();

    this.buffer = null;

    this.abortController?.abort();
    this.abortController = null;

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.closeEventSource();
    this.connectedAt = null;
    this.store.getState().setStatus('disconnected');
  }

  /** Clears session rejection state and reconnect backoff (call on auth change). */
  forgetFailures() {
    this.catchupFailureReported = false;
    this.sessionRejected = false;
    this.connectedAt = null;
    this.backoffMs = initialBackoffMs;
  }

  /** Resets failures and reconnects immediately. */
  reconnect() {
    this.forgetFailures();
    this.stop();
    void this.connect();
  }

  // Only `error` marks the stream unhealthy because reconnects run catchup.
  private publishSyncHealth(): void {
    if (!isLeader()) return;
    const health = { streamHealthy: this.store.getState().status !== 'error', cdcAway: this.cdcAway };
    setSyncHealth(health);
    postToFollowers({ type: 'sync-health', health });
  }
}

export const streamManager = new StreamManager();

// Clear any 401 session rejection after signing back in.
subscribeLocalUserChange((userId) => {
  if (userId) streamManager.forgetFailures();
});
