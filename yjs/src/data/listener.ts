// review:unreviewed

import type pg from 'pg';
import { decodeLogNotice, type LogNotice, yjsLogChannel } from '#/modules/yjs/helpers/yjs-log';
import { log } from '../lib/pino';
import { createListenerClient } from './db';

const reconnectMinMs = 1000;
const reconnectMaxMs = 30_000;

/** Status of the Postgres LISTEN client. */
export type LogListenerStatus = 'listening' | 'connecting' | 'off';

interface ListenerHandlers {
  onNotice: (notice: LogNotice) => void;
  /** Invoked after every successful LISTEN to catch up on missed notices. */
  onListening: () => void;
}

let handlers: ListenerHandlers | null = null;
let client: pg.Client | null = null;
let status: LogListenerStatus = 'off';
let attempts = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** Returns the current LISTEN client status for health checks. */
export function logListenerStatus(): LogListenerStatus {
  return status;
}

/** Starts listening for Yjs log notices with automatic reconnect; errors are handled internally. */
export function startLogListener(onNotice: ListenerHandlers['onNotice'], onListening: ListenerHandlers['onListening']): void {
  if (handlers) return;
  handlers = { onNotice, onListening };
  status = 'connecting';
  void connect();
}

/** Stops the LISTEN client permanently and cancels any pending reconnect. */
export async function stopLogListener(): Promise<void> {
  handlers = null;
  status = 'off';
  attempts = 0;
  clearTimeout(retryTimer);
  const current = client;
  client = null;
  await current?.end().catch(() => undefined);
}

async function connect(): Promise<void> {
  const next = createListenerClient();
  client = next;
  next.on('error', (err) => drop(next, err));
  next.on('end', () => drop(next));
  next.on('notification', ({ channel, payload }) => {
    if (channel !== yjsLogChannel || !payload || client !== next) return;
    const notice = decodeLogNotice(payload);
    if (notice) handlers?.onNotice(notice);
  });
  try {
    await next.connect();
    await next.query(`LISTEN ${yjsLogChannel}`);
  } catch (err) {
    drop(next, err);
    return;
  }
  if (client !== next || !handlers) return;
  if (attempts > 0) log.info('Yjs log listener reconnected', { attempts });
  attempts = 0;
  status = 'listening';
  handlers.onListening();
}

function drop(dead: pg.Client, err?: unknown): void {
  if (client !== dead) return;
  client = null;
  dead.end().catch(() => undefined);
  if (!handlers) return;
  status = 'connecting';
  const delay = Math.min(reconnectMaxMs, reconnectMinMs * 2 ** attempts++);
  log.warn(`Yjs log listener lost its connection: reconnecting in ${delay} ms`, { err });
  retryTimer = setTimeout(() => void connect(), delay);
  retryTimer.unref();
}
