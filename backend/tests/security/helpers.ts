// review:unreviewed

import { and, eq, sql } from 'drizzle-orm';
import { type GeneratePasskeyChallengeResponse, generatePasskeyChallenge, signInWithPasskey } from 'sdk';
import type { EntityRole, TenantKind } from 'shared';
import { expect } from 'vitest';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import { organizationsTable } from '#/modules/organization/organization-db';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { usersTable } from '#/modules/user/user-db';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestSession, insertPasskey, setCookiePair } from '../helpers';
import type { PasskeyAssertion } from '../software-passkey';
import { createAppClient, dataOf, type TestResult } from '../test-client';
import { emptyTables } from '../test-utils';

export interface TestTenant {
  tenantId: string;
  organization: { id: string; slug: string };
  user: { id: string; email: string };
  sessionCookie: string;
}

type Call = Awaited<ReturnType<typeof createAppClient>>;

/** Each call creates a new tenant. */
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

export interface TestOrgUser {
  id: string;
  email: string;
  sessionCookie: string;
}

export async function createOrgUser(
  _call: Call,
  tenantId: string,
  organizationId: string,
  label: string,
  role: EntityRole = memberRole,
): Promise<TestOrgUser> {
  const email = `${label}-user@security-test.com`;

  const user = await createOrganizationAdminUser(email, organizationId, role, tenantId);

  const sessionCookie = await createTestSession(user);

  return { id: user.id, email, sessionCookie };
}

/** `createOrgUser` for a passkey holder: the session is a recent passkey sign-in, which proves a second factor. */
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

/** The context `orgGuard` leaves for a member of the organization, read from the database. */
export async function orgContextOf(organization: { id: string }, userId: string) {
  const maintenanceDb = getMaintenanceDb('test setup');
  const [organizationRow] = await maintenanceDb.select().from(organizationsTable).where(eq(organizationsTable.id, organization.id));
  const tenant = await loadTenant(organizationRow.tenantId);
  if (!tenant) throw new Error(`orgContextOf: no tenant ${organizationRow.tenantId}`);
  const [user] = await maintenanceDb.select().from(usersTable).where(eq(usersTable.id, userId));
  return organizationMemberContext({ var: { db } }, { user, tenant, organization: organizationRow });
}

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

/** Postgres's error message for an insert `failSubmissionInserts` refuses. */
export const failedInsertReason = 'insert refused by a test trigger';

/** Makes Postgres refuse the insert of a submission whose message starts with `failing:`; resolves to the undo. */
export async function failSubmissionInserts() {
  const maintenanceDb = getMaintenanceDb('test trigger');
  await maintenanceDb.execute(
    sql.raw(`
      CREATE OR REPLACE FUNCTION test_fail_submission_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION '${failedInsertReason}'; END $$;
      DROP TRIGGER IF EXISTS test_fail_submission_insert ON submissions;
      CREATE TRIGGER test_fail_submission_insert BEFORE INSERT ON submissions
        FOR EACH ROW WHEN (NEW.message LIKE 'failing:%') EXECUTE FUNCTION test_fail_submission_insert();
    `),
  );
  return async () => {
    await maintenanceDb.execute(
      sql.raw('DROP TRIGGER IF EXISTS test_fail_submission_insert ON submissions; DROP FUNCTION IF EXISTS test_fail_submission_insert();'),
    );
  };
}

export const passkeysOf = (userId: string) => db.select().from(passkeysTable).where(eq(passkeysTable.userId, userId));

/** Reads the challenge, credentials and cookie pair from a passkey challenge route's answer. */
export function issuedChallenge(result: TestResult<GeneratePasskeyChallengeResponse>) {
  expect(result.response.status).toBe(200);
  const { challenge, credentials } = dataOf(result);
  return { challenge, credentials, credentialIds: credentials.map(({ id }) => id), cookie: setCookiePair(result.response, 'passkey-challenge') };
}

/** Asks for a passkey challenge for `purpose` the way the page does, from a browser holding `cookie`. */
export async function passkeyChallenge(purpose: 'authentication' | 'mfa' | 'registration', cookie?: string) {
  const call = await createAppClient();
  const headers = cookie ? { ...defaultHeaders, Cookie: cookie } : defaultHeaders;
  return issuedChallenge(await call(generatePasskeyChallenge, { body: { purpose }, headers }));
}

/** Answers a passkey challenge on the sign-in route from a browser holding `cookie`. */
export async function passkeySignIn(assertion: PasskeyAssertion, cookie: string, purpose: 'authentication' | 'mfa' = 'authentication') {
  const call = await createAppClient();
  const headers = cookie ? { ...defaultHeaders, Cookie: cookie } : defaultHeaders;
  return call(signInWithPasskey, { body: { purpose, assertion }, headers });
}
