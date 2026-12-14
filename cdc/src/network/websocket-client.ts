// review:unreviewed

import WebSocket from 'ws';
import type { CdcHealthReport } from '#/lib/cdc-socket';
import { env } from '../env';
import type { CdcOutboundMessage } from '../lib/api-messages';
import { log } from '../lib/pino';

/** A message CDC sends the API: a change, or its health report in the shape the API parses. */
type CdcSocketMessage = CdcOutboundMessage | { _control: 'health'; payload: CdcHealthReport };

const wsOpen = 1;

const apiUnreachable = () => new Error('The API is not reachable');

/** A flush waits for this socket: the wait for the next attempt stays short. */
const maxReconnectDelayMs = 5_000;

const baseReconnectDelayMs = 1_000;

type WebSocketState = 'connecting' | 'open' | 'closed' | 'reconnecting';

/**
 * Carries full row data to the API's `/internal/cdc`, which no external network or browser can reach.
 * Health reports keep the socket open: the API closes a socket it hears nothing from for 90 seconds.
 */
class WebSocketClient {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private reconnectAttempt = 0;
  private reconnectTimeout: NodeJS.Timeout | null = null;
  private readonly waiters: { resolve: () => void; reject: (error: Error) => void }[] = [];

  private closedForGood = false;

  /** Written by the client, like the three fields below. */
  state: WebSocketState = 'closed';
  /** When the last message went out; null before the first. */
  lastMessageAt: Date | null = null;
  /** Messages sent since CDC started, health reports included. */
  messagesSent = 0;
  /** From the first close or failed attempt of an outage; null while a connection is open or no attempt ended yet. */
  apiAwaySince: Date | null = null;

  /** Runs each time a connection opens, before the waiting flushes go on. */
  onOpen: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
  }

  /** Connects, and connects again after each disconnect until `close` is called. */
  connect(): void {
    if (this.state === 'connecting' || this.state === 'open') {
      return;
    }
    this.closedForGood = false;

    this.state = 'connecting';

    const headers: Record<string, string> = { 'x-cdc-secret': env.CDC_SECRET };

    log.debug('Connecting to the API', { url: this.url, attempt: this.reconnectAttempt + 1 });

    this.ws = new WebSocket(this.url, { headers });

    this.ws.on('open', () => {
      this.state = 'open';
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
      // No handleDisconnect here: a 'close' event always follows.
      log.debug('Socket to the API failed', { err: error });
    });
  }

  /**
   * Sends one message to the API.
   * @throws When no connection is open. Data that cannot be serialized throws the serializer's own error.
   */
  send(data: CdcSocketMessage): void {
    if (!this.isConnected()) throw apiUnreachable();
    this.ws?.send(JSON.stringify(data));
    this.messagesSent++;
    this.lastMessageAt = new Date();
  }

  isConnected(): boolean {
    return this.ws?.readyState === wsOpen;
  }

  /** A flush waits here while the API is away, and the changes stay in the WAL; rejects after `close`. */
  whenConnected(): Promise<void> {
    if (this.isConnected()) return Promise.resolve();
    if (this.state === 'closed' && this.closedForGood) return Promise.reject(apiUnreachable());
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /** Closes the connection for good: nothing connects again until `connect`, and every flush that waits fails. */
  close(): void {
    this.closedForGood = true;
    this.clearReconnect();
    this.ws?.close();
    this.ws = null;
    this.state = 'closed';
    for (const waiter of this.waiters.splice(0)) waiter.reject(apiUnreachable());
  }

  private handleDisconnect(): void {
    this.clearReconnect();
    // A deliberate close also fires the 'close' event.
    if (this.closedForGood) return;

    this.state = 'reconnecting';

    // Later failed attempts keep the outage's first moment.
    if (!this.apiAwaySince) {
      this.apiAwaySince = new Date();
      log.warn('API away: flushes wait and the WAL keeps the changes');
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

/** CDC's one socket to the API, and the one record of whether the API is away (`apiAwaySince`). */
export const wsClient = new WebSocketClient(cdcSocketUrl.href);
