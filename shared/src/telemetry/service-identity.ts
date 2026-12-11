// review status:unreviewed

import { appConfig } from '../config-builder/app-config.ts';
import { type OtlpSink, type OtlpSinkEnv, resolveOtlpSink } from './otlp-sink.ts';

/** What a service's traces, metrics and logs report it as, and where they go; one per process. */
export interface ServiceIdentity {
  /** Reported as `service.name`. */
  name: string;
  /** Release identifier reported as `service.version`; left off when absent. */
  version?: string;
  /** Absent, nothing is exported. */
  sink?: OtlpSink;
}

/** The identity of the service `<slug>-<suffix>`, released as `RELEASE_SHA`. */
export const serviceIdentity = (suffix: string, env: OtlpSinkEnv & { RELEASE_SHA?: string }): ServiceIdentity => ({
  name: `${appConfig.slug}-${suffix}`,
  version: env.RELEASE_SHA,
  sink: resolveOtlpSink(env, appConfig.monitoring.otlpEndpoint),
});
