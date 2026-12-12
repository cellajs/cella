// review status:unreviewed

import { appConfig } from 'shared';
import { databaseUrlEnv, loadRootEnv, serviceEnvBase } from 'shared/service/service-env';
import { defaultCdcSlotName } from 'shared/sync/replication';
import { parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

loadRootEnv(import.meta.url);

const envSchema = serviceEnvBase.extend({
  // The role needs REPLICATION to read the stream and an effective RLS bypass to write what a change leaves.
  DATABASE_CDC_URL: databaseUrlEnv('admin_role'),

  BACKEND_INTERNAL_URL: z.url().default(`http://localhost:${appConfig.services.backend.internalPort}`),
  // Authenticates CDC on its socket to the API.
  CDC_SECRET: z.string().min(16, 'CDC_SECRET must be at least 16 characters'),
  // The replication slot CDC reads; a test run reads one of its own.
  CDC_SLOT_NAME: z.string().default(defaultCdcSlotName),
});

/** Validated at module load: a missing or malformed variable stops CDC at start. */
export const env = parseEnv(envSchema, process.env);
