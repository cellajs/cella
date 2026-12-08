import { onlineManager } from '@tanstack/react-query';
import { catchUpMyStream, type StreamChange, type StreamError } from 'sdk';
import { zStreamChange, zStreamError, zStreamSignal } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { embeddedSessionParam } from 'shared/embedded-session';
import { workerAwayPing } from 'shared/sync/stream-ping';
import { streamPingMs } from 'shared/sync/sync-pace';
import type { z } from 'zod';
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';
import { embeddedSessionToken, isEmbedded } from '~/lib/embedded-context';
import { reportCriticalError } from '~/lib/tracing';
import { getRegisteredProductEntityTypes } from '~/query/basic/entity-query-registry';
import { setSyncStreamHealthy, setSyncWorkerAway } from '~/query/basic/sync-stale-state';
import { subscribeLocalUserChange } from '~/query/local-user-db';
import { reportNetworkFailure, reportReachable } from '~/query/offline/connectivity';
import { queryClient } from '~/query/query-client';
import { processStreamCatchup } from '~/query/realtime/catchup-processor';
import { handleStreamSignal } from '~/query/realtime/signal-handlers';
import { handleStreamChange } from '~/query/realtime/stream-handler';
import { syncStore } from '~/query/realtime/sync-store';
import {
  initTabCoordinator,
  isLeader,
  type LeaderMessage,
  onLeaderMessage,
  postToFollowers,
  type SyncHealth,
  tabCoordinatorStore,
} from '~/query/realtime/tab-coordinator';
import { declareViewsFromMemberships } from '~/query/realtime/view-declaration';
import { settleWithin } from '~/utils/wait-for';

const streamName = 'Stream';
/**
 * EventSource sets no header: an embedded page sends its session token in the query.
 * The URL stays out of history and logs, and the token counts only beside the browser key cookie.
 */
const streamUrl = () =>
  `${appConfig.backendUrl}/me/stream${isEmbedded ? `?${new URLSearchParams({ [embeddedSessionParam]: embeddedSessionToken() })}` : ''}`;
const maxFailures = 3;
const circuitCooldownMs = 60_000;
const initialBackoffMs = 5_000;
const maxBackoffMs = 30_000;
const backoffFactor = 2;
/** Each reconnect delay gets a random share of this: streams that dropped together do not reconnect together. */
const reconnectJitterMs = 2_000;
/** Uptime after which a failure resets the backoff: a flapping connection keeps backing off. */
const minUptimeMs = 10_000;
const healthUrl = `${appConfig.backendUrl}/auth/health`;
const changeBufferCap = 500;
/** Covers a catchup's request and processing together: a slower catchup fails. */
const catchupTimeoutMs = 60_000;
/** No event for this long, pings included: the open stream is dead. */
const streamSilenceMs = 2.5 * streamPingMs;
/** Server error codes that end the stream for good: no reconnect, the circuit stays open. */
const finalStreamErrorCodes: ReadonlySet<StreamError['code']> = new Set(['unauthorized']);

type StreamState = 'disconnected' | 'connecting' | 'catching-up' | 'live' | 'error';

interface StreamStoreState {
  state: StreamState;
}

interface StreamStoreActions {
  setState: (state: StreamState) => void;
  reset: () => void;
}

type StreamStore = StreamStoreState & StreamStoreActions;

const initStore: StreamStoreState = { state: 'disconnected' };

const createStreamStore = () =>
  createStore<StreamStore>()(
    devtools(
      (set) => ({
        ...initStore,
        setState: (state) => set({ state }),
        reset: () => set(initStore),
      }),
      { name: streamName, enabled: isDebugMode },
    ),
  );

/** A restored queue waits on this gate to replay against reconciled cache state. */
let initialCatchupResolve: (() => void) | null = null;
let initialCatchupGate: Promise<void>;

function closeInitialCatchupGate() {
  if (initialCatchupResolve) return;
  initialCatchupGate = new Promise<void>((resolve) => {
    initialCatchupResolve = resolve;
  });
}
closeInitialCatchupGate();

function resolveInitialCatchupGate() {
  initialCatchupResolve?.();
  initialCatchupResolve = null;
}

/** @param signal - Aborted past the round's bound: a late answer reaches neither followers nor this tab's cache. */
async function fetchAndProcessCatchup(signal: AbortSignal): Promise<void> {
  declareViewsFromMemberships();
  const views = syncStore.getState().getCatchupViews(getRegisteredProductEntityTypes());
  const response = await catchUpMyStream({ body: { views: views.length > 0 ? views : undefined }, signal });
  signal.throwIfAborted();
  // Posted before processing: followers fetch their gaps in parallel and get the answer even if processing fails.
  if (isLeader()) postToFollowers({ type: 'catchup', response });
  await processStreamCatchup(response);
}

/** Hands live-delivery health to the basic layer without a circular import. */
function applySyncHealth(health: SyncHealth): void {
  setSyncStreamHealthy(health.streamHealthy);
  setSyncWorkerAway(health.workerAway);
}

/** A frame this release cannot read, such as one a newer server or leader tab sends with a product type this release lacks, is dropped. */
function readFrame<T>(schema: z.ZodType<T>, value: unknown, kind: 'change' | 'signal'): T | null {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  console.debug(`[${streamName}] Failed to parse ${kind}:`, result.error);
  return null;
}

/** Owns the app's one SSE connection, held by the leader tab. */
class StreamManager {
  private eventSource: EventSource | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private abortController: AbortController | null = null;
  private consecutiveFailures = 0;
  /** A `permanent` circuit (a refused session) has no cooldown check: only a visible tab or `reconnect` retries. */
  private circuit: { openedAt: number; permanent: boolean } | null = null;
  private currentBackoff = initialBackoffMs;
  private connectedAt: number | null = null;
  private healthCheckInProgress = false;
  private visibilityHandler: (() => void) | null = null;
  private leaderUnsubscribe: (() => void) | null = null;
  private onlineUnsubscribe: (() => void) | null = null;
  private silenceTimeout: ReturnType<typeof setTimeout> | null = null;
  /** Time of the last event of any kind on the open EventSource. */
  private lastEventAt = 0;
  /** Whether the last ping reported CDC away: a down stream keeps the value until the next stream's first ping. */
  private workerAway = false;

  /**
   * Holds changes during catchup and drains them in order, losing none; null while changes apply on arrival.
   * `overflowed` once more arrived than it holds.
   */
  private buffer: StreamChange[] | 'overflowed' | null = null;

  readonly store = createStreamStore();

  constructor() {
    this.store.subscribe(() => this.publishSyncHealth());
    onLeaderMessage((message) => this.followLeader(message));
  }

  isConnected(): boolean {
    return this.eventSource?.readyState === EventSource.OPEN;
  }

  /** Subscribes before catchup: a change in the registration window reaches either the snapshot or the buffer. */
  async connect() {
    // Idempotent, cleaned up in disconnect.
    this.startVisibilityReconnect();
    this.startLeaderReconnect();
    this.startOnlineReconnect();

    const { state } = this.store.getState();
    if (state === 'catching-up' || state === 'connecting' || state === 'live') return;

    if (this.circuit) {
      console.debug(`[${streamName}] Circuit breaker open, not attempting reconnect`);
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
      this.store.getState().setState('live');
      // Paused writes go ahead at once; the follower's own catchup reads what it missed before it listened.
      resolveInitialCatchupGate();
      void this.boundedCatchup().catch((error) => console.warn(`[${streamName}] A follower's catchup failed:`, error));
      return;
    }

    // Open the firehose first; catchup runs when the server's `offset` event arrives.
    this.connectSSE(signal);
  }

  /** The coordinator delivers the leader's messages only while this tab follows. */
  private followLeader(message: LeaderMessage): void {
    // A follower has no stream of its own to judge by: it takes the leader's word, also before it connects.
    if (message.type === 'sync-health') {
      applySyncHealth(message.health);
      return;
    }
    // A tab that left the app, or has not connected yet, takes no frames and no answers.
    if (this.store.getState().state === 'disconnected') return;
    if (message.type === 'catchup') {
      processStreamCatchup(message.response).catch((error) => console.warn(`[${streamName}] Could not process the leader's catchup answer:`, error));
    } else if (message.type === 'stream-change') {
      const change = readFrame(zStreamChange, message.change, 'change');
      if (change) handleStreamChange(change);
    } else {
      const signal = readFrame(zStreamSignal, message.signal, 'signal');
      if (signal) handleStreamSignal(signal);
    }
  }

  private async runCatchupCycle(signal: AbortSignal, eventSource: EventSource) {
    try {
      this.store.getState().setState('catching-up');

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

      // Release paused mutations before draining; drain is idempotent ingestion.
      resolveInitialCatchupGate();

      // The drain is synchronous: no change interleaves, and later arrivals apply directly.
      const buffered = this.buffer ?? [];
      this.buffer = null;
      for (const change of buffered) this.applyChange(change);

      // The backoff resets only after `minUptimeMs` of uptime, in `handleStreamFailure`.
      this.consecutiveFailures = 0;
      this.connectedAt = Date.now();
      this.store.getState().setState('live');
    } catch (error) {
      if (signal.aborted || this.eventSource !== eventSource) return;
      // Catchup failed while SSE is open: close it, the reconnect cycle re-runs both phases.
      this.closeEventSource();
      this.handleCatchupFailure(error);
    }
  }

  /** Fails past `catchupTimeoutMs`: the gate paused writes wait on cannot stay closed. */
  private async boundedCatchup(): Promise<void> {
    const round = new AbortController();
    const catchup = fetchAndProcessCatchup(round.signal);
    if (await settleWithin(catchupTimeoutMs, catchup)) return catchup;
    round.abort();
    throw new Error(`Catchup took longer than ${catchupTimeoutMs / 1000}s`);
  }

  /** The one failure path of a catchup or a tab election. */
  private handleCatchupFailure(error: unknown) {
    this.consecutiveFailures++;
    const isPermanentError = this.isPermanentError(error);

    console.error(`[${streamName}] Catchup failed:`, error);
    reportCriticalError('realtime.catchup_failed', error, { stream: streamName, consecutive_failures: this.consecutiveFailures });
    this.store.getState().setState('error');

    // The gate opens on failure too: paused mutations never stay stuck.
    resolveInitialCatchupGate();

    if (isPermanentError || this.consecutiveFailures >= maxFailures) {
      this.openCircuit(isPermanentError ? 'permanent error detected' : 'max consecutive failures', isPermanentError);
      return;
    }

    this.scheduleReconnect();
  }

  private applyChange(change: StreamChange) {
    // Posted on apply: a buffered change reaches followers after the catchup answer, in the leader's order.
    postToFollowers({ type: 'stream-change', change });
    // A throw would fail the catchup's drain and close the stream.
    try {
      handleStreamChange(change);
    } catch (error) {
      console.error(`[${streamName}] stream-change handler failed:`, error);
    }
  }

  private isPermanentError(error: unknown): boolean {
    return !!error && typeof error === 'object' && 'status' in error && (error.status === 401 || error.status === 403);
  }

  private connectSSE(signal: AbortSignal) {
    // A stream that is still open here is replaced, and its watchdog goes with it.
    this.closeEventSource();
    this.store.getState().setState('connecting');
    this.buffer = [];
    let catchupStarted = false;
    const eventSource = new EventSource(streamUrl(), { withCredentials: true });
    const noteActivity = () => {
      this.lastEventAt = Date.now();
      reportReachable();
    };

    eventSource.onopen = () => {
      console.debug(`[${streamName}] SSE connected, waiting for offset...`);
    };

    eventSource.addEventListener('change', (event) => {
      noteActivity();
      try {
        const change = readFrame(zStreamChange, JSON.parse(event.data), 'change');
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
        const signal = readFrame(zStreamSignal, JSON.parse(event.data), 'signal');
        if (!signal) return;
        postToFollowers({ type: 'stream-signal', signal });
        handleStreamSignal(signal);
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
      this.workerAway = event.data === workerAwayPing;
      this.publishSyncHealth();
    });

    // Server-sent error event with a typed payload; the bare transport Event goes to `onerror`.
    eventSource.addEventListener('error', (event) => {
      if (!(event instanceof MessageEvent) || !event.data) return;
      noteActivity();
      try {
        const payload = zStreamError.safeParse(JSON.parse(event.data)).data;
        // Any other end counts as a stream failure: repeated ends before catchup open the circuit.
        if (!payload || !finalStreamErrorCodes.has(payload.code)) {
          return this.handleStreamFailure(`Server stream error: ${payload?.code ?? event.data}`);
        }
        console.debug(`[${streamName}] Server stream error:`, payload);
        this.closeEventSource();
        this.store.getState().setState('error');
        this.openCircuit(`server error: ${payload.code}`, true);
      } catch {
        // Malformed payload, let onerror handle the eventual transport close.
      }
    });

    // A server `error` frame also reaches `onerror` after its listener ran, and a closed stream fails no more.
    eventSource.onerror = (event) => {
      if (event instanceof MessageEvent || this.eventSource !== eventSource) return;
      this.handleStreamFailure('SSE error');
    };

    this.eventSource = eventSource;
    this.lastEventAt = Date.now();
    this.watchForSilence(eventSource, streamSilenceMs);
  }

  /** The one path for a stream that failed, by a transport error or by silence. */
  private handleStreamFailure(reason: string) {
    this.consecutiveFailures++;
    console.debug(`[${streamName}] ${reason}`);

    const stayedUp = this.connectedAt !== null && Date.now() - this.connectedAt >= minUptimeMs;
    if (stayedUp) this.currentBackoff = initialBackoffMs;
    this.connectedAt = null;

    this.store.getState().setState('error');
    this.closeEventSource();

    if (this.consecutiveFailures >= maxFailures) {
      this.openCircuit('max consecutive SSE failures');
      return;
    }

    this.scheduleReconnect();
  }

  /** Fails a silent stream: a browser keeps a connection to a vanished server open and reports no error. */
  private watchForSilence(eventSource: EventSource, delay: number) {
    this.silenceTimeout = setTimeout(() => {
      this.silenceTimeout = null;
      if (this.eventSource !== eventSource) return;

      const remaining = this.lastEventAt + streamSilenceMs - Date.now();
      if (remaining > 0) return this.watchForSilence(eventSource, remaining);

      // Silence can also mean a lossy link: the probe decides whether the app goes offline.
      void reportNetworkFailure();
      this.handleStreamFailure(`No event for ${streamSilenceMs / 1000}s, closing the silent stream`);
    }, delay);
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

  private openCircuit(reason: string, permanent = false) {
    this.circuit = { openedAt: Date.now(), permanent };
    console.warn(`[${streamName}] Circuit breaker opened:`, reason);
    // The stream waits out the cooldown: paused mutations replay, and the API arbitrates them by their `replayed` stx.
    resolveInitialCatchupGate();

    // Cancel the pending reconnect so it cannot fire while the circuit is open.
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.scheduleCooldownCheck(circuitCooldownMs);
  }

  /** A tab that stays visible or a leader that stays hidden hears no `visibilitychange`: the timer retries. */
  private scheduleCooldownCheck(delay: number) {
    if (this.circuit?.permanent) return;
    if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      void this.attemptReconnect();
    }, delay);
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout || this.circuit) return;

    const jitter = Math.random() * reconnectJitterMs;
    const delay = this.currentBackoff + jitter;
    this.currentBackoff = Math.min(maxBackoffMs, this.currentBackoff * backoffFactor);

    console.debug(`[${streamName}] Scheduling reconnect in`, Math.round(delay / 1000), 's');
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, delay);
  }

  /** Gated by the circuit's cooldown and a health check; `reconnect()` skips both. */
  private async attemptReconnect() {
    if (!this.circuit) {
      this.connect();
      return;
    }

    const elapsed = Date.now() - this.circuit.openedAt;
    if (elapsed < circuitCooldownMs) {
      const secondsRemaining = Math.round((circuitCooldownMs - elapsed) / 1000);
      console.debug(`[${streamName}] Circuit cooldown:`, secondsRemaining, 's remaining');
      this.scheduleCooldownCheck(circuitCooldownMs - elapsed);
      return;
    }

    if (this.healthCheckInProgress) return;
    this.healthCheckInProgress = true;

    console.debug(`[${streamName}] Circuit cooldown elapsed, checking health`);

    // A disconnect or a forced reconnect during the check ends this connect cycle, and the check's answer goes unused.
    const cycle = this.abortController;
    try {
      const healthy = await fetch(healthUrl).then(
        (response) => response.ok,
        () => false,
      );
      if (this.abortController !== cycle) return;
      if (healthy) {
        console.debug(`[${streamName}] Health check passed, reconnecting`);
        this.reconnect();
        return;
      }
      // A sign-in clears the circuit without ending this cycle: a check failing after the sign-in extends no circuit.
      if (this.circuit) this.circuit.openedAt = Date.now();
      this.scheduleCooldownCheck(circuitCooldownMs);
      console.debug(`[${streamName}] Health check failed or unreachable, extending cooldown`);
    } finally {
      this.healthCheckInProgress = false;
    }
  }

  private startVisibilityReconnect() {
    if (this.visibilityHandler) return;
    this.visibilityHandler = () => {
      if (document.visibilityState === 'visible' && isLeader() && !this.isConnected()) {
        console.debug(`[${streamName}] Tab visible, attempting reconnect...`);
        this.attemptReconnect();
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

  /** Back online: reconnect past the backoff and an open circuit, together with queries and paused mutations. */
  private startOnlineReconnect() {
    if (this.onlineUnsubscribe) return;
    let wasOnline = onlineManager.isOnline();
    this.onlineUnsubscribe = onlineManager.subscribe((online) => {
      const cameBack = online && !wasOnline;
      wasOnline = online;
      if (cameBack && isLeader() && !this.isConnected() && !this.circuit?.permanent) {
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
    resolveInitialCatchupGate();
  }

  /** Leaves the gate to the caller. */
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
    this.store.getState().setState('disconnected');
  }

  /** Call when the auth state changes. */
  resetCircuitBreaker() {
    this.consecutiveFailures = 0;
    this.circuit = null;
    this.connectedAt = null;
    this.currentBackoff = initialBackoffMs;
  }

  /** The connect that follows opens the gate: on catchup, failure, an open circuit, or at once in a follower. */
  reconnect() {
    this.resetCircuitBreaker();
    this.stop();
    this.connect();
  }

  /** Only the stream's `error` state counts as unhealthy: each reconnect runs a catchup. */
  private publishSyncHealth(): void {
    if (!isLeader()) return;
    const health: SyncHealth = { streamHealthy: this.store.getState().state !== 'error', workerAway: this.workerAway };
    applySyncHealth(health);
    postToFollowers({ type: 'sync-health', health });
  }
}

export const streamManager = new StreamManager();

/** Resolves when a leader's catchup after load or sign-in ends, at once in a follower, and when the stream stops. */
export const waitForActiveCatchup = (): Promise<void> => initialCatchupGate;

/** Resumes after catchup to replay against reconciled data: a blanket invalidation would refetch every cached list. */
export function resumeRestoredMutations(): void {
  void waitForActiveCatchup().then(() => queryClient.resumePausedMutations());
}

// A sign-in closes the gate for the queue it restores, and clears the circuit the lost session's 401 left open.
subscribeLocalUserChange((userId) => {
  if (!userId) return;
  closeInitialCatchupGate();
  streamManager.resetCircuitBreaker();
});
