import process from 'node:process';
import { logs } from '@opentelemetry/api';
import { exceptionAttributes } from '../telemetry/otel-log-transport.ts';

export interface GracefulShutdownOptions {
  /** Service name for log messages. */
  name: string;
  /** Runs once, on the first SIGINT or SIGTERM. */
  cleanup: () => Promise<void>;
  log: (msg: string) => void;
  /** How long cleanup may run before the process force-exits. */
  timeoutMs?: number;
  /** Exports batched telemetry (`OtelSDK.forceFlush`); without it a crash's record may not leave before the exit. */
  flush?: () => Promise<void>;
}

const crashFlushMs = 2000;

/** OTel SeverityNumber FATAL, inlined like INFO in `otel.ts`. */
const fatalSeverity = 21;

type CrashEvent = 'uncaughtException' | 'unhandledRejection';

async function reportCrash(name: string, event: CrashEvent, error: unknown, flush: (() => Promise<void>) | undefined) {
  const label = event === 'uncaughtException' ? 'Uncaught exception' : 'Unhandled rejection';
  process.stderr.write(`[${name}] ${label}: ${error instanceof Error ? error.stack : error}\n`);
  try {
    logs.getLogger(name).emit({
      severityNumber: fatalSeverity,
      severityText: 'fatal',
      body: label,
      attributes: error instanceof Error ? exceptionAttributes({ err: error }) : { 'exception.type': event, 'exception.message': String(error) },
    });
    if (flush) await Promise.race([flush(), new Promise((resolve) => setTimeout(resolve, crashFlushMs).unref())]);
  } catch {
    // The stderr line is already written when the report fails
  }
}

/**
 * Runs cleanup on SIGINT or SIGTERM and reports crashes; an uncaught exception also ends the process.
 * The process force-exits when cleanup hangs or a second signal arrives.
 */
export function setupGracefulShutdown(options: GracefulShutdownOptions): void {
  const { name, cleanup: cleanupFn, log: logFn, timeoutMs = 10_000, flush } = options;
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
      logFn(`Shutdown timed out after ${timeoutMs}ms: forcing exit`);
      process.exit(1);
    }, timeoutMs);
    timer.unref();

    try {
      await cleanupFn();
    } catch (err) {
      logFn(`Cleanup error: ${err instanceof Error ? err.message : err}`);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    void reportCrash(name, 'unhandledRejection', reason, flush);
  });

  process.on('uncaughtException', (err) => {
    // A second crash exits without waiting for the first crash's record
    if (crashing) process.exit(1);
    crashing = true;
    void reportCrash(name, 'uncaughtException', err, flush).finally(() => process.exit(1));
  });
}
