// review:reviewed by:flipvanhaaren (2026-12-13, 195ae6b3)

import { createServiceLog } from 'shared/telemetry/pino';
import { serviceName } from 'shared/telemetry/service-name';
import { secretLogKeys } from '#/lib/redact-keys';
import { env } from '../env';

/** Service identifier (`<slug>-yjs`) shared by the logger and OTel SDK. */
export const serviceTelemetry = serviceName('yjs', env);

/** The relay's logger with the backend's secret columns redacted. */
export const log = createServiceLog(serviceTelemetry, env, secretLogKeys);
