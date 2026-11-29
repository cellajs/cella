import { readdirSync } from 'node:fs';
import path from 'node:path';
import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { typedEntries } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { type SecretColumnTable, secretColumns } from '#/db/secret-columns';
import { mockPastIsoDate } from '#/mocks';
import { mintConnectionKey } from '#/modules/auth/flows/lti/helpers/connection-key';
import { encryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';
import { connectionsTable } from '#/modules/connections/connections-db';
import { adminRole, memberRole } from '../fixtures';
import { createTestOrganization, createTestSession, createTestUser, insertTestSession, rawJsonRequest, testTotpSecret } from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey', 'totp', 'lti'] });

/**
 * The table of each `secretColumns` entry, found by name in the `*-db.ts` files drizzle-kit reads: a table an app adds to
 * the registry needs no import here.
 */
async function findSecretTables(): Promise<[SecretColumnTable, PgTable][]> {
  const srcDir = path.resolve(import.meta.dirname, '../../src');
  const byName = new Map<string, PgTable>();
  for (const dir of ['modules', 'middlewares']) {
    for (const file of readdirSync(path.join(srcDir, dir), { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('-db.ts')) continue;
      const mod: Record<string, unknown> = await import(path.join(srcDir, dir, file));
      for (const value of Object.values(mod)) if (is(value, PgTable)) byName.set(getTableName(value), value);
    }
  }
  return typedEntries(secretColumns).map(([name]) => {
    const table = byName.get(name);
    if (!table) throw new Error(`secretColumns names ${name}, which no *-db.ts file declares`);
    return [name, table];
  });
}

let secretTables: [SecretColumnTable, PgTable][] = [];

/** Every value stored in a secret column at this moment, by table. */
async function storedSecrets() {
  const stored = {} as Record<SecretColumnTable, string[]>;
  for (const [name, table] of secretTables) {
    const rows: Record<string, unknown>[] = await db.select().from(table);
    const columns: readonly string[] = secretColumns[name];
    stored[name] = rows.flatMap((row) =>
      columns.map((column) => row[column]).filter((value): value is string => typeof value === 'string' && value !== ''),
    );
  }
  return stored;
}

/** The path of every key, at any depth of `body`, that `names` holds. */
function keysNamed(body: unknown, names: readonly string[], path = 'body'): string[] {
  if (Array.isArray(body)) return body.flatMap((item, index) => keysNamed(item, names, `${path}[${index}]`));
  if (body === null || typeof body !== 'object') return [];
  return Object.entries(body).flatMap(([key, value]) => [
    ...(names.includes(key) ? [`${path}.${key}`] : []),
    ...keysNamed(value, names, `${path}.${key}`),
  ]);
}

interface Case {
  route: string;
  /** The secret-bearing tables the response is built from. */
  tables: SecretColumnTable[];
  send: () => Promise<{ status: number; body: unknown }>;
  status: number;
  /** Values the body must contain, so a response that left the rows out cannot pass. */
  shows: () => string[];
}

/**
 * Response schemas omit every `secretColumns` entry (db/utils/drizzle-schema.ts), but nothing holds a response to its
 * schema at runtime, and a spread row type-checks with its secret still on it. These read the raw bodies the routes send
 * and look in them for every value stored in a secret column, and for the secret column names of the tables they read.
 */
describe('Secret columns in responses', async () => {
  const call = await createAppClient();
  let organization: { id: string; tenantId: string };
  let admin: { id: string; sessionCookie: string };
  let invitee: { sessionCookie: string; otherSessionId: string; invitationId: string; tokenId: string; invitationCookie: string };
  let serviceAccountId: string;
  let apiKeyId: string;
  let rolledKeyId: string;
  let ltiConnectionId: string;

  const serviceAccounts = () => `/tenants/${organization.tenantId}/organizations/${organization.id}/service-accounts`;

  /** A raw request as the admin that hands its body to `keep`, which stores the ids a later case needs. */
  const sendAndKeep = async (path: string, init: { method: string; body?: unknown }, keep: (body: Record<string, unknown>) => void) => {
    const result = await rawJsonRequest(path, admin.sessionCookie, init);
    if (result.status < 300) keep(result.body as Record<string, unknown>);
    return result;
  };

  beforeAll(async () => {
    secretTables = await findSecretTables();
    organization = await createTestOrganization();
    admin = await createFactorOrgUser(call, organization.tenantId, organization.id, 'secrets-admin', adminRole);

    // An LTI connection holds its own private key.
    ltiConnectionId = generateId();
    const issuer = 'https://lms.security-test.com';
    const config = {
      authorizationEndpoint: `${issuer}/authorize`,
      tokenEndpoint: `${issuer}/token`,
      jwksUri: `${issuer}/jwks`,
      productFamilyCode: 'test',
      version: '1',
      deploymentIds: [],
    };
    await db.insert(connectionsTable).values({
      id: ltiConnectionId,
      tenantId: organization.tenantId,
      kind: 'lti',
      issuer,
      clientId: 'secrets-client',
      name: 'lms.security-test.com',
      status: 'active',
      config,
      privateJwk: await mintConnectionKey(ltiConnectionId),
    });

    // The invitee holds the TOTP: on the admin it would make key creation ask for a step-up.
    const inviteeUser = await createTestUser('secrets-invitee@security-test.com');
    await db.insert(totpsTable).values({ userId: inviteeUser.id, secret: encryptTotpSecret(testTotpSecret), createdAt: mockPastIsoDate() });
    const invitation = await createInvitation({
      organization,
      email: inviteeUser.email,
      createdBy: admin.id,
      boundTo: inviteeUser.id,
      token: 'invoked',
    });
    invitee = {
      // Stepped up by that TOTP, as ending another of its sessions asks.
      sessionCookie: await createTestSession(inviteeUser, { steppedUpVia: 'totp' }),
      otherSessionId: (await insertTestSession(inviteeUser)).id,
      invitationId: invitation.inactiveMembership.id,
      tokenId: invitation.token.id,
      invitationCookie: invitation.invitationCookie,
    };
  });

  afterAll(async () => await clearSecurityTestData());

  // In order: later cases revoke or roll what earlier ones listed and created.
  const cases: Case[] = [
    {
      route: 'GET /auth/me',
      tables: ['sessions', 'totps'],
      send: () => rawJsonRequest('/auth/me', invitee.sessionCookie),
      status: 200,
      shows: () => [invitee.otherSessionId],
    },
    {
      route: 'POST /auth/sessions:revoke',
      tables: ['sessions'],
      send: () => rawJsonRequest('/auth/sessions:revoke', invitee.sessionCookie, { method: 'POST', body: { ids: [invitee.otherSessionId] } }),
      status: 200,
      shows: () => [invitee.otherSessionId],
    },
    {
      route: 'POST service-accounts',
      tables: ['api_keys'],
      send: () =>
        sendAndKeep(
          serviceAccounts(),
          { method: 'POST', body: { name: 'CI bot', role: memberRole, key: { name: 'deploy', scopes: 'all' } } },
          (body) => {
            serviceAccountId = (body.serviceAccount as { id: string }).id;
            apiKeyId = (body.apiKey as { id: string }).id;
          },
        ),
      status: 201,
      shows: () => [serviceAccountId, apiKeyId],
    },
    {
      route: 'GET service-accounts/{serviceAccountId}/api-keys',
      tables: ['api_keys'],
      send: () => rawJsonRequest(`${serviceAccounts()}/${serviceAccountId}/api-keys`, admin.sessionCookie),
      status: 200,
      shows: () => [apiKeyId],
    },
    {
      route: 'POST service-accounts/{serviceAccountId}/api-keys',
      tables: ['api_keys'],
      send: () =>
        sendAndKeep(`${serviceAccounts()}/${serviceAccountId}/api-keys`, { method: 'POST', body: { name: 'rolled', rollFrom: apiKeyId } }, (body) => {
          rolledKeyId = body.id as string;
        }),
      status: 201,
      shows: () => [rolledKeyId],
    },
    {
      route: 'POST service-accounts/{serviceAccountId}/api-keys/{apiKeyId}:revoke',
      tables: ['api_keys'],
      send: () => rawJsonRequest(`${serviceAccounts()}/${serviceAccountId}/api-keys/${apiKeyId}:revoke`, admin.sessionCookie, { method: 'POST' }),
      status: 200,
      shows: () => [apiKeyId],
    },
    {
      route: 'GET organizations/{organizationId}/connections',
      tables: ['connections'],
      send: () => rawJsonRequest(`/tenants/${organization.tenantId}/organizations/${organization.id}/connections`, admin.sessionCookie),
      status: 200,
      shows: () => [ltiConnectionId],
    },
    {
      route: 'GET /me/invitations',
      tables: ['tokens'],
      send: () => rawJsonRequest('/me/invitations', invitee.sessionCookie),
      status: 200,
      shows: () => [invitee.invitationId],
    },
    {
      route: 'GET /auth/token/invitation/{id}',
      tables: ['tokens'],
      send: () => rawJsonRequest(`/auth/token/invitation/${invitee.tokenId}`, invitee.invitationCookie),
      status: 200,
      shows: () => [invitee.invitationId],
    },
    {
      route: 'POST /auth/generate-passkey-challenge',
      tables: ['passkey_challenges'],
      send: () => rawJsonRequest('/auth/generate-passkey-challenge', '', { method: 'POST', body: { kind: 'authentication' } }),
      status: 200,
      shows: () => [],
    },
  ];

  it.each(cases)('must not send a stored secret via $route', async ({ send, status, tables, shows }) => {
    const { status: actual, body } = await send();
    expect(actual, JSON.stringify(body)).toBe(status);

    // Positive controls: the rows are in the body, and the tables behind them hold secrets to leak.
    const text = JSON.stringify(body);
    for (const value of shows()) expect(text).toContain(value);
    const stored = await storedSecrets();
    for (const table of tables) expect(stored[table].length, `${table} holds no secret`).toBeGreaterThan(0);

    expect(
      Object.values(stored)
        .flat()
        .filter((secret) => text.includes(secret)),
    ).toEqual([]);
    expect(
      keysNamed(
        body,
        tables.flatMap((table) => secretColumns[table]),
      ),
    ).toEqual([]);
  });
});
