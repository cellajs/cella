import { and, eq, sql } from 'drizzle-orm';
import { generatePasskeyChallenge, signInWithPasskey } from 'sdk';
import type { EntityRole, TenantKind } from 'shared';
import { expect } from 'vitest';
import { baseDb as db, getAdminDb } from '#/db/db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestSession, setCookiePair } from '../helpers';
import { type PasskeyAssertion, softwarePasskey } from '../software-passkey';
import { createAppClient, type TestResult } from '../test-client';
import { emptyTables } from '../test-utils';

export interface TestTenant {
  tenantId: string;
  organization: { id: string; slug: string };
  user: { id: string; email: string };
  sessionCookie: string;
}

type Call = Awaited<ReturnType<typeof createAppClient>>;

/** Each call produces a unique tenant, for side-by-side cross-tenant tests. */
export async function createTestTenant(_call: Call, label: string, kind: TenantKind = 'live'): Promise<TestTenant> {
  const email = `${label}-user@security-test.com`;

  // Seeded via the DB as superuser, which bypasses RLS.
  const organization = await createTestOrganization(undefined, kind);

  const user = await createOrganizationAdminUser(email, organization.id, adminRole, organization.tenantId);

  const sessionCookie = await createTestSession(user);

  return {
    tenantId: organization.tenantId,
    organization: { id: organization.id, slug: organization.slug },
    user: { id: user.id, email },
    sessionCookie,
  };
}

/** One organization per tenant, so a cross-org test needs a fresh tenant with its own org. */
export async function createSecondOrg() {
  return createTestOrganization();
}

export async function createOrgUser(_call: Call, tenantId: string, organizationId: string, label: string, role: EntityRole = memberRole) {
  const email = `${label}-user@security-test.com`;

  const user = await createOrganizationAdminUser(email, organizationId, role, tenantId);

  const sessionCookie = await createTestSession(user);

  return { id: user.id, email, sessionCookie };
}

/**
 * `createOrgUser` for a user who holds a passkey: the user's session is a passkey sign-in of a moment ago, so it proves
 * the second factor that minting an API key or consenting to an OAuth client asks.
 */
export async function createFactorOrgUser(...args: Parameters<typeof createOrgUser>) {
  const user = await createOrgUser(...args);
  await insertPasskey(user);
  return user;
}

/** The membership of `userId` in the organization itself, none of a channel below it. */
export const orgMembershipOf = async (userId: string, organizationId: string) =>
  (
    await db
      .select()
      .from(membershipsTable)
      .where(and(eq(membershipsTable.userId, userId), eq(membershipsTable.channelId, organizationId)))
  )[0];

/** Empties tenant-scoped and auth tables and everything that references them. */
export async function clearSecurityTestData() {
  await emptyTables([
    'sessions',
    'tokens',
    'passkeys',
    'identities',
    'emails',
    'memberships',
    'invitations',
    'organizations',
    'tenants',
    'users',
    'api_keys',
    'service_accounts',
    'actors',
    'oidc_payloads',
    'oauth_clients',
  ]);
}

/** What Postgres answers for the insert {@link failRequestInserts} refuses. */
export const failedInsertReason = 'insert refused by a test trigger';

/**
 * Makes Postgres refuse the insert of a public request whose message starts with `failing:`, for a reason no caller
 * caused: the failed query a server error test needs, with the request's values bound to it. Resolves to the undo.
 */
export async function failRequestInserts() {
  const adminDb = getAdminDb('test trigger');
  await adminDb.execute(
    sql.raw(`
      CREATE OR REPLACE FUNCTION test_fail_request_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION '${failedInsertReason}'; END $$;
      DROP TRIGGER IF EXISTS test_fail_request_insert ON requests;
      CREATE TRIGGER test_fail_request_insert BEFORE INSERT ON requests
        FOR EACH ROW WHEN (NEW.message LIKE 'failing:%') EXECUTE FUNCTION test_fail_request_insert();
    `),
  );
  return async () => {
    await adminDb.execute(
      sql.raw('DROP TRIGGER IF EXISTS test_fail_request_insert ON requests; DROP FUNCTION IF EXISTS test_fail_request_insert();'),
    );
  };
}

/**
 * A software passkey registered to `user` as a registration stores it: its row id, and the authenticator that answers
 * challenges for it. `counter` is the signature counter the row starts from.
 */
export async function insertPasskey(user: { id: string }, { counter = 0 } = {}) {
  const authenticator = softwarePasskey();
  const [{ id }] = await db
    .insert(passkeysTable)
    .values({
      userId: user.id,
      credentialId: authenticator.credentialId,
      publicKey: authenticator.publicKey,
      counter,
      nameOnDevice: 'Test device',
      deviceType: 'desktop',
    })
    .returning({ id: passkeysTable.id });
  return { id, ...authenticator };
}

export const passkeysOf = (userId: string) => db.select().from(passkeysTable).where(eq(passkeysTable.userId, userId));

/** The challenge a passkey challenge route issued, the credentials it names, and the cookie pair that carries it. */
export function issuedChallenge({ response, data }: TestResult) {
  expect(response.status).toBe(200);
  const { challenge, credentials } = data as { challenge: string; credentials: { id: string; transports?: string[] }[] };
  return { challenge, credentials, credentialIds: credentials.map(({ id }) => id), cookie: setCookiePair(response, 'passkey-challenge') };
}

/** A passkey challenge of `kind`, asked for as the page asks from a browser holding `cookie`. */
export async function passkeyChallenge(kind: 'authentication' | 'mfa' | 'registration', cookie?: string) {
  const call = await createAppClient();
  const headers = cookie ? { ...defaultHeaders, Cookie: cookie } : defaultHeaders;
  return issuedChallenge(await call(generatePasskeyChallenge, { body: { kind }, headers }));
}

/** Answers a passkey challenge on the sign-in route from a browser holding `cookie`. */
export async function passkeySignIn(assertion: PasskeyAssertion, cookie: string, kind: 'authentication' | 'mfa' = 'authentication') {
  const call = await createAppClient();
  const headers = cookie ? { ...defaultHeaders, Cookie: cookie } : defaultHeaders;
  return call(signInWithPasskey, { body: { kind, assertion }, headers });
}
