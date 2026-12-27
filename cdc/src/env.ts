// review:unreviewed

import { appConfig } from 'shared';
import { databaseUrlEnv, loadRootEnv, serviceEnvBase } from 'shared/service/service-env';
import { defaultCdcSlotName } from 'shared/sync/replication-constants';
import { parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

loadRootEnv(import.meta.url);

const envSchema = serviceEnvBase.extend({
  // Database login needs REPLICATION to read the WAL and effective RLS bypass to update rows.
  DATABASE_CDC_URL: databaseUrlEnv('admin_role'),

  BACKEND_INTERNAL_URL: z.url().default(`http://localhost:${appConfig.services.backend.internalPort}`),
  // Authenticates CDC on its WebSocket connection to the API.
  CDC_SECRET: z.string().min(16, 'CDC_SECRET must be at least 16 characters'),
  // Replication slot name; tests override with an isolated slot.
  CDC_SLOT_NAME: z.string().default(defaultCdcSlotName),
});

/** Validated at module load; exits on missing or invalid env vars. */
export const env = parseEnv(envSchema, process.env);
