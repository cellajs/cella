import { createServiceLog } from 'shared/telemetry/pino';
import { redactPaths } from '#/lib/redact-keys';
import { env } from '../env';

/** The worker's logger, with the backend's secret columns redacted. */
export const log = createServiceLog('cdc', env, redactPaths);
