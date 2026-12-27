// review:unreviewed

import { serviceName } from 'shared/telemetry/service-name';
import { env } from '#/env';

/** Identifies the running backend `SERVICE` in traces, metrics, and logs. */
export const serviceTelemetry = serviceName(env.SERVICE, env);
