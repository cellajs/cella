import { createServiceLog } from 'shared/telemetry/pino';
import { redactPaths } from '#/lib/redact-keys';
import { env } from '../env';

/** CDC's logger, with the backend's secret columns redacted. */
export const log = createServiceLog('cdc', env, redactPaths);
