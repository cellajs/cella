import { createServiceLog } from 'shared/telemetry/pino';
import { redactPaths } from '#/lib/redact-keys';
import { env } from '../env';

/** The relay's logger, service `yjs`, with the backend's secret columns redacted. */
export const log = createServiceLog('yjs', env, redactPaths);
