import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  type CreateServiceAccountData,
  createApiKey,
  createServiceAccount,
  listApiKeys,
  listAttachments,
  listServiceAccounts,
  revokeApiKey,
  updateOrganization,
  updateServiceAccount,
} from 'sdk';
import { appConfig, type OrganizationRole } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { dropCachedApiKeys } from '#/middlewares/guard/api-key-cache';
import { actorsTable } from '#/modules/actors/actors-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { hashToken } from '#/utils/hash-token';
import { adminRole, defaultHeaders, memberRole } from './fixtures';
import {
  createSystemAdminUser,
  createTestOrganization,
  createTestSession,
  type ErrorResponse,
  expectRefusal,
  membersOf,
  rawJsonRequest,
} from './helpers';
import { bearerHeaders } from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser, orgMembershipOf } from './security/helpers';
import { createAppClient } from './test-client';

afterEach(async () => await clearSecurityTestData());

type Scope = Exclude<NonNullable<NonNullable<CreateServiceAccountData['body']>['apiKey']>['scopes'], 'all'>[number];

describe('Service accounts and API keys', async () => {
  const call = await createAppClient();

  // Organization roles: the role registry can also span channel-only roles.
  async function orgWithAdmin(role: OrganizationRole = adminRole) {
    const org = await createTestOrganization();
    const user = await createFactorOrgUser(call, org.tenantId, org.id, `${role}-${nanoid(8)}`, role);
    return { org, user, headers: { ...defaultHeaders, Cookie: user.sessionCookie } };
  }

  async function issueKey(opts: { role?: OrganizationRole; scopes?: Scope[]; expiresAt?: string } = {}) {
    const ctx = await orgWithAdmin();
    const { data, response } = await call(createServiceAccount, {
      path: { tenantId: ctx.org.tenantId, organizationId: ctx.org.id },
      body: { name: 'CI bot', role: opts.role ?? memberRole, apiKey: { name: 'deploy', scopes: opts.scopes ?? 'all', expiresAt: opts.expiresAt } },
      headers: ctx.headers,
    });
    expect(response.status).toBe(201);
    const created = data as {
      serviceAccount: { id: string; lastSeenAt: string | null };
      apiKey: { id: string; secret: string; prefix: string; createdBy: { id: string } | null };
    };
    return { ...ctx, account: created.serviceAccount, apiKey: created.apiKey, key: created.apiKey.secret };
  }

  it('creates an account and its first key in one step, storing only the hash', async () => {
    const { account, apiKey, key } = await issueKey();

    expect(key.startsWith(`${appConfig.slug}_sk_test_`)).toBe(true);
    expect(apiKey.prefix).toBe(key.slice(0, apiKey.prefix.length));

    const [actor] = await db.select().from(actorsTable).where(eq(actorsTable.id, account.id));
    expect(actor.kind).toBe('service');
    const [row] = await db.select().from(apiKeysTable).where(eq(apiKeysTable.id, apiKey.id));
    expect(row.hash).toBe(hashToken(key));
    expect(JSON.stringify(row)).not.toContain(key);
  });

  // The role cap at the creator's own rank is unreachable with two organization roles: only an admin gets past the
  // update check, and an admin may bind either role.
  it('refuses a member creating an account', async () => {
    const member = await orgWithAdmin(memberRole);
    const { response, error } = await call(createServiceAccount, {
      path: { tenantId: member.org.tenantId, organizationId: member.org.id },
      body: { name: 'bot', role: memberRole },
      headers: member.headers,
    });
    await expectRefusal({ response, error }, 403, 'forbidden');
    const accounts = await db.select().from(serviceAccountsTable).where(eq(serviceAccountsTable.tenantId, member.org.tenantId));
    expect(accounts).toHaveLength(0);
  });

  it('authenticates a key as the service account and reads inside its organization', async () => {
    const { org, key } = await issueKey();
    const { response } = await call(listAttachments, { path: { tenantId: org.tenantId, organizationId: org.id }, headers: bearerHeaders(key) });
    expect(response.status).toBe(200);
  });

  it('writes provenance as the service account', async () => {
    const { org, key, account } = await issueKey({ role: adminRole });
    const { response } = await call(updateOrganization, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      body: { name: 'Renamed by bot' },
      headers: bearerHeaders(key),
    });
    expect(response.status).toBe(200);
    const [row] = await db.select().from(organizationsTable).where(eq(organizationsTable.id, org.id));
    expect(row.updatedBy).toBe(account.id);
  });

  it('masks the account grants with the key scopes', async () => {
    const { org, key } = await issueKey({ role: adminRole, scopes: ['attachment:read'] });
    const { response, error } = await call(updateOrganization, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      body: { name: 'Should not happen' },
      headers: bearerHeaders(key),
    });
    // The mask covers none of the route's scopes: the route refuses the key before reading the organization.
    expect({ status: response.status, error }).toMatchObject({ status: 403, error: { reason: 'insufficient_scope' } });
  });

  it('rejects a revoked key, a browser origin, and a foreign tenant', async () => {
    const { org, key, account, apiKey, headers } = await issueKey();

    const foreign = await call(listAttachments, { path: { tenantId: 'other01', organizationId: org.id }, headers: bearerHeaders(key) });
    expect(foreign.response.status).toBe(403);

    const browser = await call(listAttachments, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      headers: { ...bearerHeaders(key), Origin: appConfig.frontendUrl },
    });
    expect(browser.response.status).toBe(403);

    const revoked = await call(revokeApiKey, {
      path: { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: account.id, apiKeyId: apiKey.id },
      headers,
    });
    expect(revoked.response.status).toBe(200);

    const afterRevoke = await call(listAttachments, { path: { tenantId: org.tenantId, organizationId: org.id }, headers: bearerHeaders(key) });
    expect(afterRevoke.response.status).toBe(401);
  });

  it('rolls a key with an overlap window', async () => {
    const { org, account, apiKey, headers } = await issueKey();
    const { data, response } = await call(createApiKey, {
      path: { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: account.id },
      body: { name: 'deploy v2', rollFrom: apiKey.id, rollOverlapDays: 3 },
      headers,
    });
    expect(response.status).toBe(201);
    expect((data as { secret: string }).secret.startsWith(`${appConfig.slug}_sk_`)).toBe(true);

    const [old] = await db.select().from(apiKeysTable).where(eq(apiKeysTable.id, apiKey.id));
    expect(old.expiresAt).not.toBeNull();
    expect(new Date(old.expiresAt as string).getTime()).toBeGreaterThan(Date.now());
  });

  // A roll once issued an unscoped successor that never expired, whatever the key it replaced could do.
  it("gives a rolled key's successor its scopes and expiry", async () => {
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const { org, account, apiKey, headers } = await issueKey({ scopes: ['attachment:read'], expiresAt });
    const { data, response } = await call(createApiKey, {
      path: { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: account.id },
      body: { name: 'deploy v2', rollFrom: apiKey.id },
      headers,
    });
    expect(response.status).toBe(201);

    const [successor] = await db
      .select()
      .from(apiKeysTable)
      .where(eq(apiKeysTable.id, (data as { id: string }).id));
    expect(successor.scopes).toEqual(['attachment:read']);
    expect(new Date(successor.expiresAt as string).getTime()).toBe(new Date(expiresAt).getTime());
  });

  it('refuses a key that states no scopes', async () => {
    const { org, account, headers } = await issueKey();
    const path = `/tenants/${org.tenantId}/organizations/${org.id}/service-accounts/${account.id}/api-keys`;
    const { status } = await rawJsonRequest(path, headers.Cookie, { method: 'POST', body: { name: 'unstated' } });
    expect(status).toBe(400);
  });

  it('lists accounts and their keys for an admin, never the hash or the plaintext', async () => {
    const { org, headers, account, key } = await issueKey();
    const list = await call(listServiceAccounts, { path: { tenantId: org.tenantId, organizationId: org.id }, headers });
    expect(list.response.status).toBe(200);
    expect((list.data as { results: { id: string }[] }).results.map((item) => item.id)).toContain(account.id);

    const keys = await call(listApiKeys, { path: { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: account.id }, headers });
    expect(keys.response.status).toBe(200);
    const serialized = JSON.stringify(keys.data);
    expect(serialized).not.toContain(key);
    expect(serialized).not.toContain(hashToken(key));
  });

  it('names the user who issued a key, at creation and in the list', async () => {
    const { org, user, headers, account, apiKey } = await issueKey();
    expect(apiKey.createdBy).toMatchObject({ id: user.id, kind: 'user' });

    const keys = await call(listApiKeys, { path: { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: account.id }, headers });
    const [listed] = (keys.data as { results: { createdBy: { id: string } | null }[] }).results;
    expect(listed.createdBy).toMatchObject({ id: user.id, kind: 'user' });
  });

  it('shows when a key of the account last authenticated a request', async () => {
    const { org, headers, account, key } = await issueKey();
    expect(account.lastSeenAt).toBeNull();

    const path = { tenantId: org.tenantId, organizationId: org.id };
    const { response } = await call(listAttachments, { path, headers: bearerHeaders(key) });
    expect(response.status).toBe(200);

    // The guard does not wait for the write, so it can land after the response.
    await vi.waitFor(async () => {
      const list = await call(listServiceAccounts, { path, headers });
      const items = (list.data as { results: { id: string; lastSeenAt: string | null }[] }).results;
      expect(items.find((item) => item.id === account.id)?.lastSeenAt).not.toBeNull();
    });
  });

  // The suite runs two hours off UTC (the root vitest config): an expiry stored without its zone and read back as local
  // time lands two hours early, so a key with half an hour left reads as expired.
  it('must not accept a key that expired half an hour ago, nor refuse one with half an hour left', async () => {
    const halfAnHour = 30 * 60 * 1000;
    const read = async (issued: Awaited<ReturnType<typeof issueKey>>) =>
      call(listAttachments, { path: { tenantId: issued.org.tenantId, organizationId: issued.org.id }, headers: bearerHeaders(issued.key) });

    const expired = await read(await issueKey({ expiresAt: new Date(Date.now() - halfAnHour).toISOString() }));
    expect(expired.response.status).toBe(401);
    expect((expired.error as ErrorResponse).reason).toBe('invalid_api_key');

    const live = await read(await issueKey({ expiresAt: new Date(Date.now() + halfAnHour).toISOString() }));
    expect(live.response.status).toBe(200);
  });

  it('refuses a key from a system admin who is no admin of the organization: it would never authenticate', async () => {
    const { org } = await orgWithAdmin();
    const systemAdmin = await createSystemAdminUser(`system-${nanoid(8)}@test.com`);
    const headers = { ...defaultHeaders, Cookie: await createTestSession(systemAdmin) };
    const path = { tenantId: org.tenantId, organizationId: org.id };
    const refusal = (answer: { response: Response; error?: unknown }) => ({
      status: answer.response.status,
      reason: (answer.error as ErrorResponse | undefined)?.reason,
    });

    const withKey = await call(createServiceAccount, {
      path,
      body: { name: 'CI bot', role: memberRole, apiKey: { name: 'deploy', scopes: 'all' } },
      headers,
    });
    expect(refusal(withKey)).toEqual({ status: 403, reason: 'issuer_not_a_member' });

    // The account itself is the system admin's to make, and to hand to an admin of the organization for its keys.
    const bare = await call(createServiceAccount, { path, body: { name: 'CI bot', role: memberRole }, headers });
    expect(bare.response.status).toBe(201);
    const serviceAccountId = (bare.data as { serviceAccount: { id: string } }).serviceAccount.id;
    const key = await call(createApiKey, { path: { ...path, serviceAccountId }, body: { name: 'deploy', scopes: 'all' }, headers });
    expect(refusal(key)).toEqual({ status: 403, reason: 'issuer_not_a_member' });
  });

  it('stops a key once its issuer may no longer issue it, until another admin rolls it', async () => {
    const ada = await issueKey({ role: adminRole });
    const rename = (key: string) =>
      call(updateOrganization, {
        path: { tenantId: ada.org.tenantId, organizationId: ada.org.id },
        body: { name: `Renamed ${nanoid(4)}` },
        headers: bearerHeaders(key),
      });
    expect((await rename(ada.key)).response.status).toBe(200);

    // The organization keeps an admin through Ada's demotion.
    const ben = await createFactorOrgUser(call, ada.org.tenantId, ada.org.id, `admin-${nanoid(8)}`, adminRole);
    const { id } = await orgMembershipOf(ada.user.id, ada.org.id);
    await db.update(membershipsTable).set({ role: memberRole }).where(eq(membershipsTable.id, id));
    // Stands in for the 10 seconds another process keeps a key.
    dropCachedApiKeys(ada.account.id);
    const demoted = await rename(ada.key);
    expect({ status: demoted.response.status, reason: (demoted.error as ErrorResponse).reason }).toEqual({ status: 401, reason: 'invalid_api_key' });

    await db.delete(membershipsTable).where(eq(membershipsTable.id, id));
    dropCachedApiKeys(ada.account.id);
    expect((await rename(ada.key)).response.status).toBe(401);

    const rolled = await call(createApiKey, {
      path: { tenantId: ada.org.tenantId, organizationId: ada.org.id, serviceAccountId: ada.account.id },
      body: { name: 'deploy v2', rollFrom: ada.apiKey.id, rollOverlapDays: 1 },
      headers: { ...defaultHeaders, Cookie: ben.sessionCookie },
    });
    expect(rolled.response.status).toBe(201);
    expect((await rename((rolled.data as { secret: string }).secret)).response.status).toBe(200);
    expect((await rename(ada.key)).response.status).toBe(401);
  });

  it('refuses a key of a disabled account', async () => {
    const disabled = await issueKey();
    const readAsDisabled = () =>
      call(listAttachments, { path: { tenantId: disabled.org.tenantId, organizationId: disabled.org.id }, headers: bearerHeaders(disabled.key) });
    // A read first, so the key and its account are cached at the guard when the account is disabled.
    expect((await readAsDisabled()).response.status).toBe(200);
    const update = await call(updateServiceAccount, {
      path: { tenantId: disabled.org.tenantId, organizationId: disabled.org.id, serviceAccountId: disabled.account.id },
      body: { status: 'disabled' },
      headers: disabled.headers,
    });
    expect(update.response.status).toBe(200);
    const disabledCall = await readAsDisabled();
    expect(disabledCall.response.status).toBe(401);
    expect((disabledCall.error as ErrorResponse).reason).toBe('service_account_disabled');
  });

  it('enforces the tenant quota on accounts', async () => {
    const ctx = await orgWithAdmin();
    const [tenant] = await db.select().from(tenantsTable).where(eq(tenantsTable.id, ctx.org.tenantId));
    await db
      .update(tenantsTable)
      .set({ restrictions: { ...tenant.restrictions, quotas: { ...tenant.restrictions.quotas, serviceAccount: 1 } } })
      .where(eq(tenantsTable.id, ctx.org.tenantId));
    const path = { tenantId: ctx.org.tenantId, organizationId: ctx.org.id };
    const first = await call(createServiceAccount, { path, body: { name: 'one', role: memberRole }, headers: ctx.headers });
    expect(first.response.status).toBe(201);
    const second = await call(createServiceAccount, { path, body: { name: 'two', role: memberRole }, headers: ctx.headers });
    expect(second.response.status).toBe(403);
  });

  it('refuses a roll from an unknown key without issuing anything', async () => {
    const { org, account, headers } = await issueKey();
    const before = await db.select().from(apiKeysTable).where(eq(apiKeysTable.actorId, account.id));
    const { response } = await call(createApiKey, {
      path: { tenantId: org.tenantId, organizationId: org.id, serviceAccountId: account.id },
      body: { name: 'v2', rollFrom: '00000000-0000-4000-8000-000000000000', rollOverlapDays: 1 },
      headers,
    });
    expect(response.status).toBe(404);
    const after = await db.select().from(apiKeysTable).where(eq(apiKeysTable.actorId, account.id));
    expect(after).toHaveLength(before.length);
  });

  it('refuses revoking a key through another account and keeps the first revokedAt', async () => {
    const a = await issueKey();
    const b = await issueKey();
    const crossed = await call(revokeApiKey, {
      path: { tenantId: a.org.tenantId, organizationId: a.org.id, serviceAccountId: a.account.id, apiKeyId: b.apiKey.id },
      headers: a.headers,
    });
    expect(crossed.response.status).toBe(404);

    const path = { tenantId: a.org.tenantId, organizationId: a.org.id, serviceAccountId: a.account.id, apiKeyId: a.apiKey.id };
    expect((await call(revokeApiKey, { path, headers: a.headers })).response.status).toBe(200);
    const [{ revokedAt }] = await db.select().from(apiKeysTable).where(eq(apiKeysTable.id, a.apiKey.id));
    expect((await call(revokeApiKey, { path, headers: a.headers })).response.status).toBe(404);
    const [{ revokedAt: again }] = await db.select().from(apiKeysTable).where(eq(apiKeysTable.id, a.apiKey.id));
    expect(again).toBe(revokedAt);
  });

  it('refuses a service account without a grant at the tenant door', async () => {
    const { org, account, key } = await issueKey();
    await db.update(serviceAccountsTable).set({ bindings: [] }).where(eq(serviceAccountsTable.id, account.id));
    const { response, error } = await call(listAttachments, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      headers: bearerHeaders(key),
    });
    expect(response.status).toBe(403);
    // tenantGuard's refusal, before any organization is resolved; orgGuard's would name the organization.
    expect(membersOf(error)).toEqual({ resource: 'tenant' });
  });
});
