// review:unreviewed

import { createServiceLog } from 'shared/telemetry/pino';
import { serviceName } from 'shared/telemetry/service-name';
import { secretLogKeys } from '#/lib/redact-keys';
import { env } from '../env';

/** CDC's service name, `<slug>-cdc`, shared by its logger and its OTel SDK. */
export const serviceTelemetry = serviceName('cdc', env);

/** CDC's logger, with the backend's secret columns redacted. */
export const log = createServiceLog(serviceTelemetry, env, secretLogKeys);
