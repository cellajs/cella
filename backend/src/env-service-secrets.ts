// review status:unreviewed

import { appBackendServices } from 'shared/config-builder/service-paths';

/** The `SERVICE` values that run the app's own services (`appBackendServices`). */
export type AppBackendServiceName = keyof typeof appBackendServices;

// Cast: `Object.keys` types the keys of `appBackendServices` as plain strings.
export const appBackendServiceNames = Object.keys(appBackendServices) as AppBackendServiceName[];

/** The `SERVICE` values the backend image runs as; `migrate` is the release companion. */
export const processServices = ['api', 'mcp', 'oauth', 'jobs', 'migrate', ...appBackendServiceNames] as const;

export type ProcessService = (typeof processServices)[number];

/** Secrets only some services read; `serviceSecrets` names those services. */
const serviceSecretNames = [
  'CDC_SECRET',
  'YJS_TOKEN_PRIVATE_KEY',
  'YJS_RELAY_SECRET',
  'UNSUBSCRIBE_SECRET',
  'DATA_HASH_SECRET',
  'ADMIN_EMAIL',
] as const;

export type ServiceSecret = (typeof serviceSecretNames)[number];

/** `appBackendServices`, typed to fail the typecheck on a `reads` entry outside `serviceSecretNames`. */
const appBackendServiceReads: Readonly<Record<string, { enabled: boolean; reads?: readonly ServiceSecret[] }>> = appBackendServices;

/**
 * The services that read each secret: a VM receives only its service's secrets (`runtimeSecrets` in description.yml).
 * cella/tests/runtime-secrets.test.ts pins the two and imports this file: keep `service-paths` its only import.
 */
export const serviceSecrets: Readonly<Record<ServiceSecret, readonly ProcessService[]>> = withAppBackendServiceReaders({
  // The CDC socket, the relay's materialize route and the Yjs token route all run in the API process.
  CDC_SECRET: ['api'],
  YJS_TOKEN_PRIVATE_KEY: ['api'],
  YJS_RELAY_SECRET: ['api'],
  // The jobs service signs the unsubscribe links of the digest it runs.
  UNSUBSCRIBE_SECRET: ['api', 'mcp', 'jobs'],
  // Keys rate limits on IP and address pseudonyms (OAuth limits metadata fetches per IP) and hashes tokens.
  DATA_HASH_SECRET: ['api', 'mcp', 'oauth'],
  // Read by the admin seed alone, which the release companion (SERVICE=migrate) runs with the API's secrets.
  ADMIN_EMAIL: ['migrate'],
});

function withAppBackendServiceReaders(readers: Record<ServiceSecret, readonly ProcessService[]>) {
  for (const name of appBackendServiceNames) {
    for (const secret of appBackendServiceReads[name]?.reads ?? []) readers[secret] = [...readers[secret], name];
  }
  return readers;
}

/** A service an app may switch off in `appConfig.services`, with secrets that exist for it alone. */
type SwitchedService = 'cdc' | 'yjs';

/** The service each secret exists for alone; its routes name the same switch in `xEnabledBy`. */
const secretSwitches: Readonly<Partial<Record<ServiceSecret, SwitchedService>>> = {
  CDC_SECRET: 'cdc',
  YJS_TOKEN_PRIVATE_KEY: 'yjs',
  YJS_RELAY_SECRET: 'yjs',
};

/**
 * The service-bound secrets a process running `values.SERVICE` reads and `values` lacks.
 * @param values - Environment values; an empty string counts as absent.
 * @param services - `appConfig.services`: the secret of a service switched off there is never missing.
 * @returns The missing secret names, in table order.
 */
export function missingServiceSecrets(
  values: { SERVICE: ProcessService } & Partial<Record<ServiceSecret, unknown>>,
  services: Readonly<Record<SwitchedService, { enabled: boolean }>>,
): ServiceSecret[] {
  return serviceSecretNames.filter((name) => {
    const service = secretSwitches[name];
    return (!service || services[service].enabled) && serviceSecrets[name].includes(values.SERVICE) && !values[name];
  });
}
