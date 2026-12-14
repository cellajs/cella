// review:unreviewed

import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { gradeHealth, type HealthGrade } from './health';
import { wsClient } from './websocket-client';

/** Several reports fit within the time after which the API closes a socket it hears nothing from. */
const healthReportIntervalMs = 15_000;

/** CDC's grade, which the API passes on, and the generation of the books. */
export interface HealthReport extends HealthGrade {
  generation: number;
}

let timer: NodeJS.Timeout | null = null;

/** Sends CDC's health now: a new generation of the books and a new connection need not wait for the timer. */
export function sendHealthReport(): void {
  if (!wsClient.isConnected()) return;
  const payload: HealthReport = { ...gradeHealth(), generation: replicationState.generation };
  try {
    wsClient.send({ _control: 'health', payload });
  } catch (error) {
    // Called from a timer and the socket's open event, where a throw would end the process.
    log.warn('Health report failed', { err: error });
  }
}

/** Sends CDC's health report to the API on a timer and each time the socket opens. */
export function startHealthReporter(): void {
  if (timer) return;
  wsClient.onOpen = sendHealthReport;
  timer = setInterval(sendHealthReport, healthReportIntervalMs);
  timer.unref?.();
}

/** Ends the reports at shutdown. */
export function stopHealthReporter(): void {
  wsClient.onOpen = null;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
