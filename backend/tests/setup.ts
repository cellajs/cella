// review:unreviewed

import { appConfig } from 'shared';
import type { FederationConfig } from 'shared/config-builder/types';
import { testDatabaseName, withDatabase } from 'shared/testing/test-db';
import { vi } from 'vitest';
import { testFederationKey } from './fixtures';

// Swaps in the worker's own database, made by global-setup.ts, before any app module reads the env.
for (const key of ['DATABASE_URL', 'DATABASE_ADMIN_URL'] as const) {
  const url = process.env[key];
  if (url) process.env[key] = withDatabase(url, testDatabaseName);
}

// Adds the test federation for the SSO suites before any app module loads: schemas list the federation keys on import.
// global-setup.ts adds it to the sign-in method checks of an app's test databases.
const federations: Record<string, FederationConfig> = appConfig.federations;
federations[testFederationKey] ??= {
  name: 'SURFconext',
  issuer: 'https://connect.test.surfconext.nl',
  idpMetadataUrl: 'https://metadata.test.surfconext.nl/idps-metadata.xml',
  scopes: ['openid'],
  clientAuthMethod: 'client_secret_basic',
  tenantClaim: 'schac_home_organization',
  snapshotClaims: ['eduperson_affiliation', 'eduperson_scoped_affiliation'],
  addressAuthority: true,
};

// Every limiter passes every request; a test of a real limiter calls `vi.unmock('#/middlewares/rate-limiter/core')`.
vi.mock('#/middlewares/rate-limiter/core', async () => (await import('./test-utils')).rateLimiterCoreMock());
vi.mock('#/middlewares/rate-limiter/buckets', async (importOriginal) => (await import('./test-utils')).rateLimiterHelpersMock(importOriginal));

// Every email renders for real and is recorded for `sentEmails`; test mode sends none.
// The config's `clearMocks` empties the record before each test.
vi.mock('#/lib/mailer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/lib/mailer')>();
  return { ...actual, mailer: { ...actual.mailer, sendEmails: vi.fn(actual.mailer.sendEmails) } };
});

// The core suite runs without a job store: a producer's `send` is recorded, and a test runs the queue's handler itself.
vi.mock('#/lib/pg-boss', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/lib/pg-boss')>();
  const producer = { send: vi.fn(async () => null) };
  return { ...actual, getPgBoss: vi.fn(async () => producer) };
});

// No test reaches object storage: by default every key identifies a stored 1-byte object and every delete succeeds.
// Its client sends over `node:https`, which the `fetch` stub below does not cover.
vi.mock('#/lib/object-storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/lib/object-storage')>();
  return {
    ...actual,
    storedObjectSize: vi.fn(async () => 1),
    deleteStoredObjects: vi.fn(async () => {}),
    deleteStoredPrefix: vi.fn(async () => 0),
    listStoredPrefix: vi.fn(async function* () {}),
  };
});

// `guardedFetch` runs for real; a test fakes a nonexistent host through `vi.mocked(guardedFetch)`.
vi.mock('#/lib/guarded-fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/lib/guarded-fetch')>();
  return { ...actual, guardedFetch: vi.fn(actual.guardedFetch) };
});

// Every outbound request gets an empty 200: no test reaches the network unless it calls `vi.unstubAllGlobals()`.
vi.stubGlobal(
  'fetch',
  vi.fn(async (input: unknown) => {
    if (input instanceof Request) {
      const json = () =>
        input
          .clone()
          .json()
          .catch(() => ({}));
      return { ok: true, status: 200, json, text: async () => '', clone: () => input.clone() };
    }
    const emptyBody = { json: async () => ({}), text: async () => '' };
    return { ok: true, status: 200, ...emptyBody, clone: () => emptyBody };
  }),
);
