// review:flipvanhaaren status:reviewed (2026-12-13, 5dbaf84d)

import { appConfig } from 'shared';
import { env } from '#/env';

// Targets the backend port directly: the Vite proxy serializes requests and resets connections.
const backendMountPath = new URL(appConfig.apiUrl).pathname.replace(/\/$/, '');
export const baseUrl = `http://localhost:${appConfig.services.backend.port}${backendMountPath}`;

// Without a connection string, `pg` connects to a default database of its own.
if (!env.DATABASE_ADMIN_URL) throw new Error('DATABASE_ADMIN_URL is required for bench');
/** Superuser connection: seeds bypass RLS, and cleanup sets `session_replication_role` to skip FK triggers. */
export const dbUrl = env.DATABASE_ADMIN_URL;
