// review:unreviewed

import WebSocket from 'ws';
import type { CdcHealthReport } from '#/lib/cdc-socket';
import { env } from '../env';
import type { CdcOutboundMessage } from '../lib/api-messages';
import { log } from '../lib/pino';

/** Outbound CDC-to-API WebSocket message: change payload or health report. */
type CdcSocketMessage = CdcOutboundMessage | { _control: 'health'; payload: CdcHealthReport };

const wsOpen = 1;

const apiUnreachable = () => new Error('The API is not reachable');

/** Cap on WebSocket reconnect backoff while the API is away. */
const maxReconnectDelayMs = 5_000;

const baseReconnectDelayMs = 1_000;

/**
 * Delivers row changes to the API's internal `/internal/cdc` WebSocket endpoint.
 * Health reports keep the connection open: the API closes one that is silent for `cdcReportStaleMs`.
 */
class WebSocketClient {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private reconnectAttempt = 0;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private readonly waiters: { resolve: () => void; reject: (error: Error) => void }[] = [];

  private closedForGood = false;

  /** Total messages sent since startup, including health reports; exported as `cdc.ws.messages_sent`. */
  messagesSent = 0;
  /** Start of current API outage; null while connected or before any failed attempt. */
  apiAwaySince: Date | null = null;

  /** Invoked when a WebSocket connection opens, before `whenConnected` resolves. */
  onOpen: (() => void) | null = null;
  /** Invoked at the start of an API outage, not at a deliberate `close`. */
  onAway: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  /** Connects and auto-reconnects on disconnect until `close` is called. */
  connect(): void {
    this.closedForGood = false;

    const headers: Record<string, string> = { 'x-cdc-secret': env.CDC_SECRET };

    log.debug('Connecting to the API', { url: this.url, attempt: this.reconnectAttempt + 1 });

    this.ws = new WebSocket(this.url, { headers });

    this.ws.on('open', () => {
      this.apiAwaySince = null;
      this.reconnectAttempt = 0;

      log.info('API reachable');

      this.onOpen?.();
      for (const waiter of this.waiters.splice(0)) waiter.resolve();
    });

    this.ws.on('close', (code, reason) => {
      log.debug('Socket to the API closed', { code, reason: reason.toString() });
      this.handleDisconnect();
    });

    this.ws.on('error', (error) => {
      // Disconnect handling runs in the 'close' event that always follows 'error'.
      log.debug('Socket to the API failed', { err: error });
    });
  }

  /**
   * Sends a JSON message to the API.
   * @throws If no WebSocket connection is open or serialization fails.
   */
  send(data: CdcSocketMessage): void {
    if (!this.isConnected()) throw apiUnreachable();
    this.ws?.send(JSON.stringify(data));
    this.messagesSent++;
  }

  isConnected(): boolean {
    return this.ws?.readyState === wsOpen;
  }

  /** Resolves once connected while the API is unreachable; rejects after `close`. */
  whenConnected(): Promise<void> {
    if (this.isConnected()) return Promise.resolve();
    if (this.closedForGood) return Promise.reject(apiUnreachable());
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /** Permanently closes the WebSocket connection and rejects a pending `whenConnected`. */
  close(): void {
    this.closedForGood = true;
    this.clearReconnect();
    this.ws?.close();
    this.ws = null;
    for (const waiter of this.waiters.splice(0)) waiter.reject(apiUnreachable());
  }

  private handleDisconnect(): void {
    this.clearReconnect();
    // Deliberate close also emits 'close'.
    if (this.closedForGood) return;

    // Preserve first disconnect timestamp across retry attempts.
    if (!this.apiAwaySince) {
      this.apiAwaySince = new Date();
      log.warn('API away: CDC stops reading and the WAL keeps the changes');
      this.onAway?.();
    }

    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimeout) return;

    const exponentialDelay = Math.min(maxReconnectDelayMs, baseReconnectDelayMs * 2 ** this.reconnectAttempt);
    const jitter = exponentialDelay * 0.2 * (Math.random() * 2 - 1);
    const delay = Math.round(exponentialDelay + jitter);

    this.reconnectAttempt++;

    log.debug('Next attempt to connect to the API scheduled', { attempt: this.reconnectAttempt, delayMs: delay });

    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
  }
}

const cdcSocketUrl = new URL('/internal/cdc', env.BACKEND_INTERNAL_URL);
cdcSocketUrl.protocol = cdcSocketUrl.protocol === 'https:' ? 'wss:' : 'ws:';

/** Singleton WebSocket client to the API and source of API reachability (`apiAwaySince`). */
export const wsClient = new WebSocketClient(cdcSocketUrl.href);
