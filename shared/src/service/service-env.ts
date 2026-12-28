// review:reviewed by:flipvanhaaren (2026-12-12, 9a34223f)

import { existsSync } from 'node:fs';
import process from 'node:process';
import { z } from 'zod';
import { severityLevels } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';
import { type LocalDatabaseRole, localDatabaseUrl } from '../local-database.ts';
import { envFlag } from '../utils/parse-env.ts';
import { checkoutRelease } from './checkout-release.ts';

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

/** Minimum length of a signing or authenticating secret. */
export const minSecretLength = 16;

/** A secret of at least `min` characters; the message identifies the variable. */
export const secretEnv = (name: string, min = minSecretLength) => z.string().min(min, `${name} must be at least ${min} characters`);

/** The backend's internal listener, as CDC and the Yjs relay reach it. */
export const backendInternalUrlEnv = z.url().default(`http://localhost:${appConfig.services.backend.internalPort}`);

/** Base env services */
export const serviceEnvBase = z.object({
  // PEM CA cert for the managed Postgres TLS connection; in production the DB client fails fast without it.
  DATABASE_SSL_CA: z.string().optional(),

  // The OTel exporters read these from the environment themselves, the per-signal variables too.
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),

  // Git SHA baked into the image at build; a checkout without it reports its HEAD commit.
  RELEASE_SHA: z.string().default(checkoutRelease),

  PINO_LOG_LEVEL: z.enum([...severityLevels, 'silent']).optional(),
  DEBUG: envFlag('false'),
});
