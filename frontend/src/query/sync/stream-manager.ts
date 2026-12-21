// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { catchUpMyStream, type StreamChange, type StreamError } from 'sdk';
import { zCatchUpMyStreamResponse, zStreamChange, zStreamError, zStreamSignal } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { embeddedSessionParam } from 'shared/embedded-session';
import { cdcAwayPing } from 'shared/sync/stream-ping';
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
/**
 * EventSource sets no header: an embedded page sends its session token in the query.
 * The URL stays out of history and logs, and the token counts only beside the browser key cookie.
 */
const streamUrl = () =>
  `${appConfig.apiUrl}/me/stream${isEmbedded ? `?${new URLSearchParams({ [embeddedSessionParam]: embeddedSessionSecret() })}` : ''}`;
const initialBackoffMs = 5_000;
const maxBackoffMs = 60_000;
const backoffFactor = 2;
/** Least jitter range added to each reconnect delay: streams that dropped together drift apart. */
const reconnectJitterMs = 2_000;
/** Uptime after which a failure resets the backoff: a flapping connection keeps backing off. */
const minUptimeMs = 10_000;
const changeBufferCap = 500;
/** A catchup, request and processing together, that takes longer fails. */
const catchupTimeoutMs = 60_000;
/** No event for this long, pings included: the open stream is dead. */
const streamSilenceMs = 2.5 * streamPingMs;
/** Server error codes that refuse the session: the stream ends, and no timer or back-online reconnect follows. */
const finalStreamErrorCodes: ReadonlySet<StreamError['code']> = new Set(['unauthorized']);

type StreamStatus = 'disconnected' | 'connecting' | 'catching-up' | 'live' | 'error';

interface StreamStoreState {
  status: StreamStatus;
  setStatus: (status: StreamStatus) => void;
}

/** @param signal - Aborted past the round's bound: a late answer reaches neither followers nor this browser tab's cache. */
async function fetchAndProcessCatchup(signal: AbortSignal): Promise<void> {
  declareLanesFromMemberships();
  const lanes = catchupLanes(getRegisteredProductEntityTypes());
  const response = await catchUpMyStream({ body: { lanes: lanes.length > 0 ? lanes : undefined }, signal });
  signal.throwIfAborted();
  // Posted before processing: followers fetch their gaps in parallel and get the answer even if processing fails.
  if (isLeader()) postToFollowers({ type: 'catchup', response });
  await handleStreamCatchup(response);
}

/** A frame this release cannot read, such as one a newer server or leader tab sends with a product type this release lacks, is dropped. */
function readFrame<T>(schema: z.ZodType<T>, value: unknown, kind: 'change' | 'signal' | 'catchup' | 'sync-health'): T | null {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  console.debug(`[${streamName}] Failed to parse ${kind}:`, result.error);
  return null;
}

/** Owns the app's one SSE connection, held by the leader tab: catchup, reconnect and backoff. */
class StreamManager {
  private eventSource: EventSource | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private abortController: AbortController | null = null;
  /** Set once a catchup failure is reported, until the stream is live: a run of failures reports only its first. */
  private catchupFailureReported = false;
  /** Set by a refused session: no reconnect follows, not even back online, until the browser tab shows or `reconnect` runs. */
  private sessionRefused = false;
  private backoffMs = initialBackoffMs;
  private connectedAt: number | null = null;
  private visibilityHandler: (() => void) | null = null;
  private leaderUnsubscribe: (() => void) | null = null;
  private onlineUnsubscribe: (() => void) | null = null;
  private silenceTimeout: ReturnType<typeof setTimeout> | null = null;
  /** Time of the last frame of any kind on the open EventSource. */
  private lastFrameAt = 0;
  /** What this browser tab's own stream last said of CDC, kept while the stream is down until the next stream's first ping. */
  private cdcAway = false;

  /**
   * Holds changes during catchup and drains them in order, losing none; null while changes apply on arrival.
   * `overflowed` once more arrived than it holds.
   */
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

    if (this.sessionRefused) {
      console.debug(`[${streamName}] Session refused, not connecting`);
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

  /** The coordinator delivers the leader's messages only while this browser tab follows. */
  private followLeader(message: LeaderMessage): void {
    // A follower has no stream of its own to judge by: it takes the leader's word, also before it connects.
    if (message.type === 'sync-health') {
      const health = readFrame(syncHealthSchema, message.health, 'sync-health');
      if (health) setSyncHealth(health);
      return;
    }
    // A browser tab that left the app, or has not connected yet, takes no frames and no answers.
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

  /** A round of its own or the leader's answer: after a failure this browser tab connects again, as a leader does. */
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

  /** The catchup of one round, failed and aborted once it takes longer than `catchupTimeoutMs`. */
  private async boundedCatchup(): Promise<void> {
    const round = new AbortController();
    const catchup = fetchAndProcessCatchup(round.signal);
    if (await settleWithin(catchupTimeoutMs, catchup)) return catchup;
    round.abort();
    throw new Error(`Catchup took longer than ${catchupTimeoutMs / 1000}s`);
  }

  /** The one failure path of a catchup or a tab election; only a refused session ends the stream. */
  private handleCatchupFailure(error: unknown) {
    console.error(`[${streamName}] Catchup failed:`, error);
    if (!this.catchupFailureReported) captureHandledError('realtime.catchup_failed', error, { stream: streamName });
    this.catchupFailureReported = true;
    this.store.getState().setStatus('error');

    if (this.isPermanentError(error)) return this.endForRejectedSession('catchup refused');
    this.scheduleReconnect();
  }

  private applyChange(change: StreamChange) {
    // Posted on apply: a buffered change reaches followers after the catchup answer, in the leader's order.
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

    // The keepalive proves the stream alive and carries the server's one standing fact: whether CDC is away.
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
    this.sessionRefused = true;
    console.warn(`[${streamName}] Session refused, stream ended:`, reason);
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
        this.sessionRefused = false;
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
      if (cameBack && isLeader() && !this.isConnected() && !this.sessionRefused) {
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

  /** Clears a refused session and the backoff; call when the auth state changes. */
  forgetFailures() {
    this.catchupFailureReported = false;
    this.sessionRefused = false;
    this.connectedAt = null;
    this.backoffMs = initialBackoffMs;
  }

  /** Connects again at once, past the backoff and a refused session. */
  reconnect() {
    this.forgetFailures();
    this.stop();
    void this.connect();
  }

  /** Only the `error` status counts against the stream's health: each reconnect runs a catchup. */
  private publishSyncHealth(): void {
    if (!isLeader()) return;
    const health = { streamHealthy: this.store.getState().status !== 'error', cdcAway: this.cdcAway };
    setSyncHealth(health);
    postToFollowers({ type: 'sync-health', health });
  }
}

export const streamManager = new StreamManager();

// A sign-in clears the refusal the lost session's 401 left.
subscribeLocalUserChange((userId) => {
  if (userId) streamManager.forgetFailures();
});
