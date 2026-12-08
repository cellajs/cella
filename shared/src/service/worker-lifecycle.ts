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
  /** Exports the telemetry still batched (`OtelSDK.forceFlush`); without it a crash's record may not leave before the exit. */
  flush?: () => Promise<void>;
}

/** How long a crash waits for its record to leave before the process exits. */
const crashFlushMs = 2000;

/** OpenTelemetry's SeverityNumber FATAL, inlined as `otel.ts` inlines INFO: a record of an exception no code caught. */
const fatalSeverity = 21;

type CrashEvent = 'uncaughtException' | 'unhandledRejection';

/**
 * Writes a crash to stderr and sends it as a FATAL log record with its `exception.*` attributes through the global
 * logger provider, then waits up to `crashFlushMs` for `flush`. A thrown value that is no Error names the event as its
 * type.
 */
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
    // A report that fails leaves the stderr line
  }
}

/**
 * Shutdown and crash handling for api, cdc and yjs: runs cleanup on SIGINT/SIGTERM, force-exits
 * when cleanup hangs or a second signal arrives, and reports unhandledRejection and
 * uncaughtException to stderr and as a FATAL log record. An uncaught exception then ends the process.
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
    // A second crash while the first one's record leaves
    if (crashing) process.exit(1);
    crashing = true;
    void reportCrash(name, 'uncaughtException', err, flush).finally(() => process.exit(1));
  });
}
