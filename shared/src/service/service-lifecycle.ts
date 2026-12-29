// review:reviewed by:flipvanhaaren (2026-12-12, 8cb571b7)

import { Server as HttpServer } from 'node:http';
import type { Server } from 'node:net';
import process from 'node:process';
import { logs } from '@opentelemetry/api';
import { withoutFailedQuery } from '../telemetry/failed-query.ts';
import { exceptionAttributes } from '../telemetry/log-record.ts';
import type { OtelSDK } from '../telemetry/otel.ts';
import { redactText } from '../telemetry/redact.ts';

export interface GracefulShutdownOptions {
  /** Service name for log messages. */
  name: string;
  log: (msg: string) => void;
  /** Flushed when the process crashes, and shut down after `cleanup`. */
  otel: OtelSDK;
  /** Runs once, on the first SIGINT or SIGTERM. */
  cleanup: () => unknown;
}

/** How long cleanup and the telemetry shutdown may run before the process force-exits. */
const shutdownTimeoutMs = 10_000;

/** How long a closing listener waits for open responses. Two in turn and the telemetry shutdown fit in `shutdownTimeoutMs`. */
const closeWaitMs = 4000;

const crashFlushMs = 2000;

/** OTel SeverityNumber FATAL, inlined like INFO in `otel.ts`. */
const fatalSeverity = 21;

interface RunAsServiceOptions extends Omit<GracefulShutdownOptions, 'cleanup'> {
  start: () => Promise<unknown>;
  /** The shutdown's cleanup. */
  stop: () => unknown;
}

/**
 * Runs a service in a process of its own: starts and verifies its telemetry, installs the shutdown handler, then awaits `start`.
 * The handler comes first: a `start` that resolves only once its service stops, as CDC's does, still stops on a signal.
 */
export async function runAsService({ name, log, otel, start, stop }: RunAsServiceOptions): Promise<void> {
  otel.start();
  void otel.verifyConnection();
  setupGracefulShutdown({ name, log, otel, cleanup: stop });
  await start();
}

/**
 * Runs cleanup, then the telemetry shutdown, on SIGINT or SIGTERM and reports crashes; an uncaught exception also ends the process.
 * The process force-exits when cleanup hangs or a second signal arrives.
 */
export function setupGracefulShutdown({ name, log: logFn, otel, cleanup }: GracefulShutdownOptions): void {
  let shuttingDown = false;
  let crashing = false;

  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      logFn(`Second ${signal} received: forcing exit`);
      process.exit(1);
    }
    shuttingDown = true;
    logFn(`Received ${signal}, shutting down ${name}...`);

    const timer = setTimeout(() => {
      logFn(`Shutdown timed out after ${shutdownTimeoutMs}ms: forcing exit`);
      process.exit(1);
    }, shutdownTimeoutMs);
    timer.unref();

    // Telemetry last: it exports what the cleanup logged.
    for (const step of [cleanup, otel.shutdown]) {
      try {
        await step();
      } catch (err) {
        logFn(`Cleanup error: ${err instanceof Error ? err.message : err}`);
      }
    }
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    void reportCrash(name, 'unhandledRejection', reason, otel.forceFlush);
  });

  process.on('uncaughtException', (err) => {
    // A second crash exits without waiting for the first crash's record
    if (crashing) process.exit(1);
    crashing = true;
    void reportCrash(name, 'uncaughtException', err, otel.forceFlush).finally(() => process.exit(1));
  });
}

type CrashEvent = 'uncaughtException' | 'unhandledRejection';

async function reportCrash(name: string, event: CrashEvent, thrown: unknown, flush: () => Promise<void>) {
  const error = withoutFailedQuery(thrown);
  const label = event === 'uncaughtException' ? 'Uncaught exception' : 'Unhandled rejection';
  process.stderr.write(`[${name}] ${label}: ${redactText(String(error instanceof Error ? error.stack : error))}\n`);
  try {
    logs.getLogger(name).emit({
      severityNumber: fatalSeverity,
      severityText: 'fatal',
      body: label,
      attributes: error instanceof Error ? exceptionAttributes({ err: error }) : { 'exception.type': event, 'exception.message': String(error) },
    });
    await Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, crashFlushMs).unref())]);
  } catch {
    // The stderr line is already written when the report fails
  }
}

/**
 * Stops accepting and resolves once the open responses have ended; after `closeWaitMs` it closes what is still open.
 * @param server - Undefined when the service stops before its listener started.
 */
export async function closeServer(server: Server | undefined): Promise<void> {
  if (!server) return;
  const isHttp = server instanceof HttpServer;
  // Node keeps the socket of a response that ends after `close` for the whole keep-alive timeout.
  if (isHttp) Object.assign(server, { keepAliveTimeout: 1, keepAliveTimeoutBuffer: 0 });
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (isHttp) server.closeAllConnections();
      resolve();
    }, closeWaitMs);
    // Node closes idle connections here. It counts a response as idle while a slow reader takes its last bytes, and cuts it.
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
