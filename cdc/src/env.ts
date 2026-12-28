// review:unreviewed

import { backendInternalUrlEnv, databaseUrlEnv, loadRootEnv, secretEnv, serviceEnvBase } from 'shared/service/service-env';
import { parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';
import { defaultCdcSlotName } from './constants';

loadRootEnv(import.meta.url);

const envSchema = serviceEnvBase.extend({
  // Database login needs REPLICATION to read the WAL and effective RLS bypass to update rows.
  DATABASE_CDC_URL: databaseUrlEnv('admin_role'),

  BACKEND_INTERNAL_URL: backendInternalUrlEnv,
  // Authenticates CDC on its WebSocket connection to the API.
  CDC_SECRET: secretEnv('CDC_SECRET'),
  // Replication slot name; tests override with an isolated slot.
  CDC_SLOT_NAME: z.string().default(defaultCdcSlotName),
});

/** Validated at module load; exits on missing or invalid env vars. */
export const env = parseEnv(envSchema, process.env);
