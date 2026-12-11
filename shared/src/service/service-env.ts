// review status:unreviewed

import { existsSync } from 'node:fs';
import process from 'node:process';
import { z } from 'zod';
import { severityLevels } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import { type LocalDatabaseRole, localDatabaseUrl } from '../local-database.ts';
import { envFlag } from '../utils/parse-env.ts';
import { checkoutRelease } from './checkout-release.ts';

/** The values `NODE_ENV` takes in every service. */
export const nodeEnvs = ['development', 'production', 'test'] as const;

/**
 * Loads the root `.env` for a module two folders below the root; variables already in the environment win.
 * A test process loads nothing: a developer's keys never reach a test.
 */
export function loadRootEnv(moduleUrl: string): void {
  // biome-ignore lint/style/noProcessEnv: runs before any env module exists.
  if (process.env.VITEST) return;
  const envFile = new URL('../../.env', moduleUrl);
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

/** A database URL: a local stack defaults to the dev container as `role`, a deployed one receives it as a runtime secret. */
export const databaseUrlEnv = (role: LocalDatabaseRole) => (appConfig.isLocal ? z.url().default(localDatabaseUrl('dev', role)) : z.url());

/** Base env of CDC and the Yjs relay; each extends it with fields of its own. */
export const serviceEnvBase = z.object({
  // PEM CA cert that verifies the Postgres TLS connection; required in production, provisioned by `pulumi up`.
  DATABASE_SSL_CA: z.string().optional(),
  // The OTel exporters read these and their per-signal variants from the environment themselves.
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),
  // Git SHA baked into the image at build time, else the checkout's HEAD, which the browser bundle reports too.
  RELEASE_SHA: z.string().default(checkoutRelease),

  NODE_ENV: z.enum(nodeEnvs).default('development'),
  PINO_LOG_LEVEL: z.enum([...severityLevels, 'silent']).optional(),
  DEBUG: envFlag('false'),
});
