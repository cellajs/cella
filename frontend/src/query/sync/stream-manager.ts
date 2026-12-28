// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { catchUpMyStream, type GetMyStreamData } from 'sdk';
import { zStreamChange, zStreamPing, zStreamSignal } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import { embeddedSessionParam } from 'shared/embedded-session';
import { streamPingMs } from 'shared/sync/sync-pace';
import { parseJson } from 'shared/utils/parse-json';
import type { z } from 'zod';
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { isDebugMode } from '~/env';
import { reportNetworkFailure, reportReachable } from '~/lib/connectivity';
import { embeddedSessionSecret, isEmbedded } from '~/lib/embedded-context';
import { captureHandledError } from '~/lib/monitoring';
import { isPageVisible, onPageVisibilityChange } from '~/lib/page-visibility';
import { getRegisteredProductEntityTypes } from '~/query/lists/entity-query-registry';
import { setSyncHealth } from '~/query/lists/sync-stale-state';
import { declareLanesFromMemberships, handleStreamCatchup } from '~/query/sync/catchup';
import { handleStreamChange } from '~/query/sync/stream-changes';
import { handleStreamSignal } from '~/query/sync/stream-signals';
import { catchupLanes } from '~/query/sync/sync-store';
import { initTabCoordinator, type LeaderMessage, onLeaderMessage, postToFollowers } from '~/query/sync/tab-coordinator';
import { isLeader, tabCoordinatorStore } from '~/query/sync/tab-coordinator-store';
import { settleWithin } from '~/utils/waits';

const streamName = 'Stream';
const streamPath: GetMyStreamData['url'] = '/me/stream';
// EventSource cannot set custom headers; embedded frames pass the session token in query params alongside the browser key cookie.
const streamUrl = () =>
  `${appConfig.apiUrl}${streamPath}${isEmbedded ? `?${new URLSearchParams({ [embeddedSessionParam]: embeddedSessionSecret() })}` : ''}`;
const initialBackoffMs = 5_000;
const maxBackoffMs = 60_000;
const backoffFactor = 2;
const reconnectJitterMs = 2_000;
const catchupTimeoutMs = 60_000;
// Treat an open stream with no events or pings for this duration as dead.
const streamSilenceMs = 2.5 * streamPingMs;

type StreamStatus = 'disconnected' | 'connecting' | 'catching-up' | 'live' | 'error';

interface StreamStoreState {
  status: StreamStatus;
  setStatus: (status: StreamStatus) => void;
}

async function fetchAndProcessCatchup(signal: AbortSignal): Promise<void> {
  await declareLanesFromMemberships();
  signal.throwIfAborted();
  const lanes = catchupLanes(getRegisteredProductEntityTypes());
  const response = await catchUpMyStream({ body: { lanes: lanes.length > 0 ? lanes : undefined }, signal });
  signal.throwIfAborted();
  // Broadcast before local processing so followers fetch gaps in parallel.
  if (isLeader()) postToFollowers({ type: 'catchup', response });
  await handleStreamCatchup(response, signal);
}

// Drops frames this release cannot parse (e.g., unknown product types from a newer server).
function readFrame<T>(schema: z.ZodType<T>, value: unknown, kind: 'change' | 'signal' | 'ping'): T | null {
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
  private backoffMs = initialBackoffMs;
  private silenceTimeout: ReturnType<typeof setTimeout> | undefined;
  // Latest CDC reachability flag from stream pings, preserved across reconnects until the next ping.
  private cdcAway = false;
  // How wide the last ping told this client to spread a reconnect: every stream of a restarted API ends at once.
  private reconnectSpreadMs = 0;

  readonly store = createStore<StreamStoreState>()(
    devtools((set) => ({ status: 'disconnected', setStatus: (status) => set({ status }) }), { name: streamName, enabled: isDebugMode }),
  );

  constructor() {
    this.store.subscribe(() => this.publishSyncHealth());
    onLeaderMessage((message) => this.followLeader(message));
    onPageVisibilityChange(() => isPageVisible() && this.wake());
    tabCoordinatorStore.subscribe(() => this.wake());
    // An outage of the API ends for every client at once: each wakes at its own moment of the spread.
    onlineManager.subscribe((online) => online && setTimeout(() => this.wake(), Math.random() * this.reconnectSpreadMs));
  }

  /** Subscribes before catchup: a change in the registration window reaches the snapshot or the stream. */
  async connect() {
    const { status } = this.store.getState();
    if (status === 'catching-up' || status === 'connecting' || status === 'live') return;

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
      this.settleFollowerCatchup(this.boundedCatchup(signal));
      return;
    }

    // Open the firehose first; catchup runs when the server's `offset` event arrives.
    this.connectSSE(signal);
  }

  // Processes leader broadcasts while this browser tab is a follower.
  private followLeader(message: LeaderMessage): void {
    // Followers adopt leader sync health even before connecting.
    if (message.type === 'sync-health') {
      setSyncHealth(message.health);
      return;
    }
    if (this.store.getState().status === 'disconnected') return;
    if (message.type === 'catchup') {
      const signal = this.abortController?.signal;
      this.settleFollowerCatchup(declareLanesFromMemberships().then(() => handleStreamCatchup(message.response, signal)));
    } else if (message.type === 'stream-change') {
      handleStreamChange(message.change);
    } else {
      handleStreamSignal(message.signal);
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
      console.debug(`[${streamName}] Fetching catchup`);
      await this.boundedCatchup(signal);
      if (signal.aborted || this.eventSource !== eventSource) return;
      console.debug(`[${streamName}] Catchup complete`);

      this.forgetFailures();
      this.store.getState().setStatus('live');
    } catch (error) {
      if (signal.aborted || this.eventSource !== eventSource) return;
      this.handleCatchupFailure(error);
    }
  }

  // Aborts and rejects catchup if it exceeds `catchupTimeoutMs`, or once `signal` aborts.
  private async boundedCatchup(signal: AbortSignal): Promise<void> {
    const round = new AbortController();
    const catchup = fetchAndProcessCatchup(AbortSignal.any([signal, round.signal]));
    if (await settleWithin(catchupTimeoutMs, catchup)) return catchup;
    round.abort();
    throw new Error(`Catchup took longer than ${catchupTimeoutMs / 1000}s`);
  }

  private handleCatchupFailure(error: unknown) {
    console.error(`[${streamName}] Catchup failed:`, error);
    if (!this.catchupFailureReported) captureHandledError('realtime.catchup_failed', error, { stream: streamName });
    this.catchupFailureReported = true;
    this.handleStreamFailure('Reconnecting to catch up again');
  }

  private connectSSE(signal: AbortSignal) {
    // A stream that is still open here is replaced, and its watchdog goes with it.
    this.closeEventSource();
    this.store.getState().setStatus('connecting');
    let catchupStarted = false;
    const eventSource = new EventSource(streamUrl(), { withCredentials: true });
    const noteActivity = () => {
      this.watchForSilence();
      reportReachable();
    };

    eventSource.onopen = () => {
      console.debug(`[${streamName}] SSE connected, waiting for offset...`);
    };

    // A change and a signal are handled at once, also during catchup: a range starts at its lane's cursor.
    eventSource.addEventListener('change', (event) => {
      noteActivity();
      try {
        const change = readFrame(zStreamChange, parseJson(event.data), 'change');
        if (!change) return;
        postToFollowers({ type: 'stream-change', change });
        handleStreamChange(change);
      } catch (error) {
        console.debug(`[${streamName}] Failed to parse change:`, error);
      }
    });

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

    // Keepalive ping also reports whether CDC is unreachable, and the spread for the next reconnect.
    eventSource.addEventListener('ping', (event) => {
      noteActivity();
      const ping = readFrame(zStreamPing, parseJson(event.data), 'ping');
      if (ping) {
        this.cdcAway = ping.cdcAway;
        this.reconnectSpreadMs = ping.reconnectSpreadMs;
      }
      this.publishSyncHealth();
    });

    // The server's `error` event carries the code and the reason of its end; a transport error carries nothing.
    eventSource.onerror = (event) => {
      if (this.eventSource !== eventSource) return;
      this.handleStreamFailure(event instanceof MessageEvent ? `Server ended the stream: ${event.data}` : 'SSE error');
    };

    this.eventSource = eventSource;
    this.watchForSilence();
  }

  /** The one path for every stream that ends by itself: closed, unhealthy, and opened again after the backoff. */
  private handleStreamFailure(reason: string) {
    console.debug(`[${streamName}] ${reason}`);
    this.closeEventSource();
    this.store.getState().setStatus('error');
    this.scheduleReconnect();
  }

  /** Fails a silent stream: a browser keeps a connection to a vanished server open and reports no error. */
  private watchForSilence() {
    clearTimeout(this.silenceTimeout);
    this.silenceTimeout = setTimeout(() => {
      // Silence can also mean a lossy link: the probe decides whether the app goes offline.
      void reportNetworkFailure();
      this.handleStreamFailure(`No event for ${streamSilenceMs / 1000}s, closing the silent stream`);
    }, streamSilenceMs);
  }

  /** The one place a stream closes, with its silence watchdog: no timer outlives a stream. */
  private closeEventSource() {
    clearTimeout(this.silenceTimeout);
    this.eventSource?.close();
    this.eventSource = null;
  }

  private scheduleReconnect() {
    if (this.reconnectTimeout) return;

    const jitter = Math.random() * Math.max(reconnectJitterMs, this.reconnectSpreadMs, this.backoffMs / 5);
    const delay = this.backoffMs + jitter;
    this.backoffMs = Math.min(maxBackoffMs, this.backoffMs * backoffFactor);

    console.debug(`[${streamName}] Scheduling reconnect in`, Math.round(delay / 1000), 's');
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      void this.connect();
    }, delay);
  }

  /** The page's one early reconnect: the tab is shown, leads, or is back online. */
  private wake() {
    const { status } = this.store.getState();
    // A follower is live without a stream of its own, and needs one once it leads.
    const promoted = status === 'live' && isLeader() && !this.eventSource;
    if ((status !== 'error' && !promoted) || !onlineManager.isOnline()) return;
    console.debug(`[${streamName}] Woken, reconnecting...`);
    this.reconnect();
  }

  private forgetFailures() {
    this.catchupFailureReported = false;
    this.backoffMs = initialBackoffMs;
  }

  /** Closes the stream; only `connect()` or `reconnect()` opens it again. */
  disconnect() {
    this.abortController?.abort();
    this.abortController = null;

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    this.closeEventSource();
    this.backoffMs = initialBackoffMs;
    this.store.getState().setStatus('disconnected');
  }

  /** Opens a new stream at once, past the backoff. */
  reconnect() {
    this.disconnect();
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
