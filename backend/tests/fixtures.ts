// review:unreviewed

import type { LogRecordExporter, ReadableLogRecord } from '@opentelemetry/sdk-logs';
import { appConfig, hierarchy } from 'shared';
import type { OtelSDKOptions } from 'shared/telemetry/otel';

export const defaultHeaders = { 'Content-Type': 'application/json', 'x-forwarded-for': '123.123.123.123', Origin: appConfig.frontendUrl };

export const signUpUser = { email: 'test-user@example.com' };

/** The organization's most privileged and default roles; tests run unchanged in an app with other role names. */
export const adminRole = hierarchy.getMostPrivilegedRole('organization');
/** Never `participant`, the least role of an organization with channels below it, which reads none of its rows. */
export const memberRole: typeof adminRole = hierarchy.getLeastInviteRole('organization');

/** The federation the SSO suites sign in through: the template's config declares it, and `setup.ts` adds it to an app's. */
export const testFederationKey = 'surfconext';

/** Widens the literal types that `satisfies` gives the config defaults. */
type Settable<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends readonly (infer U)[]
        ? readonly Settable<U>[]
        : T;

/**
 * Sets fields of a config object.
 * @returns A restore function; a file-wide override skips it, since each test file loads its own modules.
 */
export function overrideConfig<T extends object>(target: T, overrides: { [K in keyof T]?: Settable<T[K]> }) {
  const before = new Map(Object.keys(overrides).map((key) => [key, Reflect.get(target, key)]));
  Object.assign(target, overrides);
  return () => {
    for (const [key, value] of before) {
      if (value === undefined) Reflect.deleteProperty(target, key);
      else Reflect.set(target, key, value);
    }
  };
}

/** Transloadit keys a test sets on `env`; the secret lets a test sign as Transloadit. */
export const transloaditTestKeys = { TRANSLOADIT_KEY: 'test-transloadit-key', TRANSLOADIT_SECRET: 'test-transloadit-secret' };

/** Transloadit's response to creating an Assembly that is still uploading. */
export const assemblyCreatedResponse = (assemblyId: string) =>
  new Response(
    JSON.stringify({
      ok: 'ASSEMBLY_UPLOADING',
      assembly_id: assemblyId,
      assembly_ssl_url: `https://api2.transloadit.com/assemblies/${assemblyId}`,
      tus_url: 'https://api2.transloadit.com/resumable/files/',
    }),
  );

export type ExportedSpan = Parameters<NonNullable<OtelSDKOptions['traceExporter']>['export']>[0][number];
export { collectingExporter } from 'shared/testing/telemetry';

/** A log record exporter that keeps every record it receives. */
export const collectingLogExporter = (records: ReadableLogRecord[]): LogRecordExporter => ({
  export: (batch, done) => {
    records.push(...batch);
    done({ code: 0 });
  },
  shutdown: async () => {},
  forceFlush: async () => {},
});
