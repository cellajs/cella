import { appWorkers } from 'shared/config-builder/workers.app';

/** The app's own workers of the backend's bundle (`appWorkers`), by the `SERVICE` value that runs each. */
export type AppWorkerService = keyof typeof appWorkers;

// Object.keys types its keys as strings; they are the leaf's own.
export const appWorkerServices = Object.keys(appWorkers) as AppWorkerService[];

/** The services the backend image runs as (`SERVICE`): the API, a worker of the template's or the app's, or the release companion. */
export const processServices = ['api', 'mcp', 'oauth', 'jobs', 'migrate', ...appWorkerServices] as const;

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

/** Each app worker's service-bound secrets: a name no `serviceSecretNames` entry has fails the typecheck. */
const appWorkerReads: Readonly<Record<string, { reads?: readonly ServiceSecret[] }>> = appWorkers;

/**
 * The services that read each service-bound secret. A worker VM receives only the secrets its own service reads
 * (`runtimeSecrets` in cella/infra/description.yml; cella/tests/runtime-secrets.test.ts pins the two together). The
 * env schema requires each one in its services alone, and code reads it through `serviceSecret` in env.ts. That test
 * imports this file too: it imports only the app's worker leaf.
 */
export const serviceSecrets: Readonly<Record<ServiceSecret, readonly ProcessService[]>> = withAppWorkerReaders({
  // The internal listener (the CDC socket, the relay's materialize route) and the Yjs token route run in the API process.
  CDC_SECRET: ['api'],
  YJS_TOKEN_PRIVATE_KEY: ['api'],
  YJS_RELAY_SECRET: ['api'],
  // The digest's unsubscribe links are signed where the digest runs: the jobs worker.
  UNSUBSCRIBE_SECRET: ['api', 'mcp', 'jobs'],
  // The rate limiter keys an IP or address by its pseudonym (the OAuth face limits metadata fetches per IP); tokens hash under it.
  DATA_HASH_SECRET: ['api', 'mcp', 'oauth'],
  // Read by the admin seed alone, which the release companion (SERVICE=migrate) runs with the API's secrets.
  ADMIN_EMAIL: ['migrate'],
});

/** `readers` with each app worker added to the secrets it `reads`. */
function withAppWorkerReaders(readers: Record<ServiceSecret, readonly ProcessService[]>) {
  for (const name of appWorkerServices) {
    for (const secret of appWorkerReads[name]?.reads ?? []) readers[secret] = [...readers[secret], name];
  }
  return readers;
}

/** A service an app may switch off in `appConfig.services`, with secrets that exist for it alone. */
type SwitchedService = 'cdc' | 'yjs';

/** The service each such secret exists for, the switch its routes name in `xEnabledBy`. */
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
