// review:reviewed by:flipvanhaaren (2026-12-27, 37515303)

import process from 'node:process';
import { config } from '../config/config.default.ts';
import { objectKeys } from './utils/object-keys.ts';

/** The PostgreSQL containers of `backend/compose.yaml`, by purpose; every checkout of one app shares them. */
export type LocalDatabase = 'dev' | 'test' | 'testbed';

/** Ports of app number 0; `devAppIndex` adds ten per app, and the last digit tells the three apart. */
const basePorts: Record<LocalDatabase, number> = { dev: 5432, test: 5434, testbed: 5470 };

/** With `DATABASE_TEST_PORT` set, `pnpm docker:test` and the test scripts that call it start no container. */
const portEnvNames: Record<LocalDatabase, string> = { dev: 'DATABASE_PORT', test: 'DATABASE_TEST_PORT', testbed: 'DATABASE_TESTBED_PORT' };

/** The roles `backend/compose.yaml` and the backend's role setup create, with their passwords. */
const passwords = { postgres: 'postgres', runtime_role: 'dev_password', admin_role: 'dev_password', yjs_role: 'dev_password' } as const;

export type LocalDatabaseRole = keyof typeof passwords;

/** The host port `database` listens on for this app; its env variable, when set, wins. */
export const localDatabasePort = (database: LocalDatabase): number =>
  // biome-ignore lint/style/noProcessEnv: read before any env module exists, by the vitest configs and the compose wrapper.
  Number(process.env[portEnvNames[database]]) || basePorts[database] + config.devAppIndex * 10;

/** A connection URL for `database` as `role`; `name` is the database inside the server. */
export const localDatabaseUrl = (database: LocalDatabase, role: LocalDatabaseRole, name = 'postgres'): string =>
  `postgres://${role}:${passwords[role]}@0.0.0.0:${localDatabasePort(database)}/${name}`;

/** The env `backend/compose.yaml` reads: the project name and the host port of each database. */
export const composeEnv = (): Record<string, string> => ({
  PROJECT_SLUG: config.slug,
  ...Object.fromEntries(objectKeys(basePorts).map((database) => [portEnvNames[database], String(localDatabasePort(database))])),
});
