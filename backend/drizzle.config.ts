// review status:unreviewed

import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';
import { localDatabaseUrl } from 'shared/local-database';

// drizzle-kit runs this file from backend/ in a process of its own; variables already set win over .env.
if (existsSync('../.env')) process.loadEnvFile('../.env');

// Drizzle Studio and push use the admin URL, which RLS does not restrict; the fallback is the dev superuser.
const databaseAdminUrl = process.env.DATABASE_ADMIN_URL || localDatabaseUrl('dev', 'postgres');

/**
 * Drizzle configuration.
 * @link https://orm.drizzle.team/docs/drizzle-config-file
 */
export default defineConfig({
  // drizzle-kit scans this glob: every table in a `*-db.ts` file registers by existing, an app's included.
  schema: ['./src/modules/**/*-db.ts', './src/middlewares/**/*-db.ts'],
  out: './drizzle',
  dialect: 'postgresql',
  // Roles come from scripts/db/create-db-roles.ts; drizzle-kit leaves roles alone by default (entities.roles = false).
  dbCredentials: {
    url: databaseAdminUrl,
  },
});
