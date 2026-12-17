// review:unreviewed

import { serviceName } from 'shared/telemetry/service-name';
import { env } from '#/env';

/** Every backend SERVICE shares the image; traces, metrics and logs name the process they came from. */
export const service = serviceName(env.SERVICE, env);
