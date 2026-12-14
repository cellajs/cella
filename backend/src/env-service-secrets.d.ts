// review:unreviewed

import { appBackendServices } from 'shared/config-builder/service-paths';
/** The `SERVICE` values that run the app's own services (`appBackendServices`). */
export type AppBackendServiceName = keyof typeof appBackendServices;
export declare const appBackendServiceNames: never[];
/** The `SERVICE` values the backend image runs as; `migrate` is the release companion. */
export declare const processServices: readonly ['api', 'mcp', 'oauth', 'jobs', 'migrate', ...never[]];
export type ProcessService = (typeof processServices)[number];
/** Secrets only some services read; `serviceSecrets` names those services. */
declare const serviceSecretNames: readonly [
  'CDC_SECRET',
  'YJS_TOKEN_PRIVATE_KEY',
  'YJS_RELAY_SECRET',
  'UNSUBSCRIBE_SECRET',
  'DATA_HASH_SECRET',
  'ADMIN_EMAIL',
];
export type ServiceSecret = (typeof serviceSecretNames)[number];
/**
 * The services that read each secret: a VM receives only its service's secrets (`runtimeSecrets` in description.yml).
 * cella/tests/runtime-secrets.test.ts pins the two and imports this file: keep `service-paths` its only import.
 */
export declare const serviceSecrets: Readonly<Record<ServiceSecret, readonly ProcessService[]>>;
/** A service an app may switch off in `appConfig.services`, with secrets that exist for it alone. */
type SwitchedService = 'cdc' | 'yjs';
/**
 * The service-bound secrets a process running `values.SERVICE` reads and `values` lacks.
 * @param values - Environment values; an empty string counts as absent.
 * @param services - `appConfig.services`: the secret of a service switched off there is never missing.
 * @returns The missing secret names, in table order.
 */
export declare function missingServiceSecrets(
  values: {
    SERVICE: ProcessService;
  } & Partial<Record<ServiceSecret, unknown>>,
  services: Readonly<
    Record<
      SwitchedService,
      {
        enabled: boolean;
      }
    >
  >,
): ServiceSecret[];
