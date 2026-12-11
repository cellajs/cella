// review status:unreviewed

import { envFlag, parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

const envSchema = z.object({
  VITE_DEBUG: envFlag('false'),
  VITE_DEBUG_I18N: envFlag('false'),
  /** Overrides the config's monitoring DSN on this machine, in development and tunnel mode only. */
  VITE_MONITORING_DSN: z.url({ protocol: /^https?$/ }).optional(),
});

export const env = parseEnv(envSchema, import.meta.env);

export const isDebugMode = env.VITE_DEBUG;
