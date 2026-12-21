// review:unreviewed

import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { gradeHealth } from './health';
import { wsClient } from './websocket-client';

/** Health report interval; well below the API's idle WebSocket close timeout. */
const healthReportIntervalMs = 15_000;

let timer: NodeJS.Timeout | null = null;

/** Sends an immediate health report on generation updates and WebSocket reconnects. */
export function sendHealthReport(): void {
  if (!wsClient.isConnected()) return;
  const payload = { ...gradeHealth(), generation: replicationState.generation };
  try {
    wsClient.send({ _control: 'health', payload });
  } catch (error) {
    // Called from timer and WebSocket open event where an unhandled throw crashes the process.
    log.warn('Health report failed', { err: error });
  }
}

/** Starts periodic and on-open health reporting to the API. */
export function startHealthReporter(): void {
  if (timer) return;
  wsClient.onOpen = sendHealthReport;
  timer = setInterval(sendHealthReport, healthReportIntervalMs);
  timer.unref?.();
}

/** Stops periodic health reporting at shutdown. */
export function stopHealthReporter(): void {
  wsClient.onOpen = null;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
