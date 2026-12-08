import { readdirSync } from 'node:fs';
import path from 'node:path';
import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { typedEntries } from 'shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { type SecretColumnTable, secretColumns } from '#/db/secret-columns';
import { adminRole, memberRole } from '../fixtures';
import { createTestOrganization, createTestUser, rawJsonRequest } from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser } from './helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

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
 * Response schemas omit every `secretColumns` entry (db/utils/drizzle-schema.ts), and in tests an answer with a member
 * its schema does not declare answers 500 (`x-routes.ts`). These routes answer secret material by design, under fields
 * their schemas declare: each case reads the raw body and looks in it for every value stored in a secret column.
 */
describe('Secret columns in responses', async () => {
  const call = await createAppClient();
  let organization: { id: string; tenantId: string };
  let admin: { id: string; sessionCookie: string };
  let invitee: { invitationId: string; tokenId: string; invitationCookie: string };
  let serviceAccountId: string;
  let apiKeyId: string;
  let rolledKeyId: string;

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

    const inviteeUser = await createTestUser('secrets-invitee@security-test.com');
    const invitation = await createInvitation({
      organization,
      email: inviteeUser.email,
      createdBy: admin.id,
      boundTo: inviteeUser.id,
      token: 'invoked',
    });
    invitee = {
      invitationId: invitation.inactiveMembership.id,
      tokenId: invitation.token.id,
      invitationCookie: invitation.invitationCookie,
    };
  });

  afterAll(async () => await clearSecurityTestData());

  // In order: the roll reads the key the first case created.
  const cases: Case[] = [
    {
      route: 'POST service-accounts',
      tables: ['api_keys'],
      send: () =>
        sendAndKeep(
          serviceAccounts(),
          { method: 'POST', body: { name: 'CI bot', role: memberRole, apiKey: { name: 'deploy', scopes: 'all' } } },
          (body) => {
            serviceAccountId = (body.serviceAccount as { id: string }).id;
            apiKeyId = (body.apiKey as { id: string }).id;
          },
        ),
      status: 201,
      shows: () => [serviceAccountId, apiKeyId],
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
  });
});
