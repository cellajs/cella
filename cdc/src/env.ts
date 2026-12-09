import { appConfig } from 'shared';
import { localDatabaseUrl } from 'shared/local-database';
import { loadRootEnv, serviceEnvBase } from 'shared/service/service-env';
import { parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

loadRootEnv(import.meta.url);

const envSchema = serviceEnvBase.extend({
  // The role needs REPLICATION to read the stream and an effective RLS bypass to write what a change leaves.
  DATABASE_CDC_URL: appConfig.isLocal ? z.url().default(localDatabaseUrl('dev', 'admin_role')) : z.url(),

  BACKEND_INTERNAL_URL: z.url().default(`http://localhost:${appConfig.services.backend.internalPort}`),
  // Authenticates CDC on its socket to the API.
  CDC_SECRET: z.string().min(16, 'CDC_SECRET must be at least 16 characters'),
});

/** Validated at module load: a missing or malformed variable stops CDC at start. */
export const env = parseEnv(envSchema, process.env);
