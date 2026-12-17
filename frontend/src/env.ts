// review:reviewed by:flipvanhaaren (2026-12-12, 0ce89e9a)

import { envFlag, parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

const envSchema = z.object({
  VITE_DEBUG: envFlag('false'),
  VITE_DEBUG_I18N: envFlag('false'),
  VITE_MONITORING: envFlag('false'),
  VITE_PAGE_EDITOR: envFlag('false'),
});

export const env = parseEnv(envSchema, import.meta.env);

export const isDebugMode = env.VITE_DEBUG;
