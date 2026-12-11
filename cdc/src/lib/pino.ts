// review status:unreviewed

import { createServiceLog } from 'shared/telemetry/pino';
import { serviceIdentity } from 'shared/telemetry/service-identity';
import { redactPaths } from '#/lib/redact-keys';
import { env } from '../env';

/** CDC's telemetry identity, `<slug>-cdc`, shared by its logger and its OTel SDK. */
export const service = serviceIdentity('cdc', env);

/** CDC's logger, with the backend's secret columns redacted. */
export const log = createServiceLog(service, env, redactPaths);
