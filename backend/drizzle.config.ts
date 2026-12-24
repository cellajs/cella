// review:reviewed by:flipvanhaaren (2026-12-12, a956cbd4)

import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';
import { localDatabaseUrl } from 'shared/local-database';

// drizzle-kit runs this file from backend/ in a process of its own; variables already set win over .env.
if (existsSync('../.env')) process.loadEnvFile('../.env');

// Drizzle Studio and push use the maintenance login, which RLS does not restrict; the fallback is the dev superuser.
const databaseAdminUrl = process.env.DATABASE_ADMIN_URL || localDatabaseUrl('dev', 'postgres');

/** The files that hold the Drizzle tables, relative to backend/. The immutability side effect reads the same files. */
export const tableFileGlobs = ['./src/modules/**/*-db.ts', './src/middlewares/**/*-db.ts'];

/**
 * Drizzle configuration.
 * @link https://orm.drizzle.team/docs/drizzle-config-file
 */
export default defineConfig({
  schema: tableFileGlobs,
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: databaseAdminUrl,
  },
});
