import { appConfig } from 'shared';
import { yjsTokenVerifyKey } from 'shared/documents/yjs-token';
import { localDatabaseUrl } from 'shared/local-database';
import { loadRootEnv, workerEnvBase } from 'shared/service/worker-env';
import { envFlag, parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';

loadRootEnv(import.meta.url);

const envSchema = workerEnvBase.extend({
  // A local stack defaults to the dev container; a deployed one receives it as a runtime secret.
  DATABASE_URL: appConfig.isLocal ? z.url().default(localDatabaseUrl('dev', 'runtime_role')) : z.url(),
  // The password of the relay's own login, yjs_role, which the release sets: the relay logs in with it on DATABASE_URL's
  // server. A deployed relay refuses to start without it; a local one without it logs in as the runtime role.
  DATABASE_YJS_ROLE_PASSWORD: appConfig.isDeployed
    ? z.string().min(16, 'DATABASE_YJS_ROLE_PASSWORD must be at least 16 characters')
    : z.string().optional(),

  // The public half of the backend's token key: verifies editor tokens, cannot sign one.
  YJS_TOKEN_PUBLIC_KEY: z.string().refine(
    (value) => {
      try {
        yjsTokenVerifyKey(value);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'YJS_TOKEN_PUBLIC_KEY must be a base64url Ed25519 public key' },
  ),
  // Authenticates the relay on the backend's internal materialize route.
  YJS_RELAY_SECRET: z.string().min(16, 'YJS_RELAY_SECRET must be at least 16 characters'),
  // The backend's internal listener; its routes are not on the public API.
  BACKEND_INTERNAL_URL: z.url().default(`http://localhost:${appConfig.services.backend.internalPort}`),
  // The log listener holds one more connection, outside this pool.
  YJS_DATABASE_POOL_MAX: z.coerce.number().default(10),

  // A relay without a database: in-memory connection limiter, no TLS CA requirement, no log listener and no sweep.
  NODB: envFlag('false'),
});

/** The relay's environment, parsed at import: a missing or malformed variable stops the relay before it listens. */
export const env = parseEnv(envSchema, process.env);
