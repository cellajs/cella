// review:reviewed by:flipvanhaaren (2026-12-12, 8f81a9df)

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

/** Validated env vars for the Yjs relay; throws at import on missing or invalid values. */
export const env = parseEnv(envSchema, process.env);
