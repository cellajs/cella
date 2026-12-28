// review:unreviewed

import type { Log } from '../telemetry/pino.ts';
import type { ServiceTelemetry } from '../telemetry/service-name.ts';

export type MockLog<TMock> = Record<keyof Log, TMock>;

export const createMockLog = <TMock>(fn: () => TMock): MockLog<TMock> => ({
  trace: fn(),
  debug: fn(),
  info: fn(),
  warn: fn(),
  error: fn(),
  fatal: fn(),
});

/** A service's `lib/pino` module: its log and a service that exports nothing. */
export const createMockPinoModule = <TMock>(fn: () => TMock) => ({
  log: createMockLog(fn),
  serviceTelemetry: { name: 'test-service' } satisfies ServiceTelemetry,
});
