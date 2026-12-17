// review:reviewed by:flipvanhaaren (2026-12-13, 195ae6b3)

import { createServiceLog } from 'shared/telemetry/pino';
import { serviceName } from 'shared/telemetry/service-name';
import { redactPaths } from '#/lib/redact-keys';
import { env } from '../env';

/** The relay's service name, `<slug>-yjs`, shared by its logger and its OTel SDK. */
export const service = serviceName('yjs', env);

/** The relay's logger with the backend's secret columns redacted. */
export const log = createServiceLog(service, env, redactPaths);
