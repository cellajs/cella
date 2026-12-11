// review status:unreviewed

import { serviceIdentity } from 'shared/telemetry/service-identity';
import { env } from '#/env';

/** Every backend SERVICE shares the image; traces, metrics and logs name the process they came from. */
export const service = serviceIdentity(env.SERVICE, env);
