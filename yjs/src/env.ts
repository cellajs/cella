// review:flipvanhaaren status:reviewed (2026-12-12, 8f81a9df)

import { appConfig } from 'shared';
import { databaseUrlEnv, loadRootEnv, serviceEnvBase } from 'shared/service/service-env';
import { parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

loadRootEnv(import.meta.url);

const envSchema = serviceEnvBase.extend({
  DATABASE_YJS_URL: databaseUrlEnv('yjs_role'),
  YJS_TOKEN_PUBLIC_KEY: z.string(),
  YJS_RELAY_SECRET: z.string().min(16, 'YJS_RELAY_SECRET must be at least 16 characters'),
  BACKEND_INTERNAL_URL: z.url().default(`http://localhost:${appConfig.services.backend.internalPort}`),
  YJS_DATABASE_POOL_MAX: z.coerce.number().default(10),
});

/** The relay's environment, parsed at import: a missing or malformed variable stops the relay before it listens. */
export const env = parseEnv(envSchema, process.env);
