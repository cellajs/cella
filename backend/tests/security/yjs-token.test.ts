import { getYjsToken, updateAttachment } from 'sdk';
import { appConfig } from 'shared';
import { verifyYjsToken, yjsTokenVerifyKey } from 'shared/documents/yjs-token';
import { assumeMemberAttachmentPolicy } from 'shared/testing/member-policy';
import { testYjsTokenPublicKey } from 'shared/testing/yjs-token-keys';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAdminDb } from '#/db/db';
import { defineBackendModule } from '#/lib/module';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { mockStxFor } from '#/schemas/sync-transaction-mocks';
import { adminRole, defaultHeaders } from '../fixtures';
import { createOrganizationAdminUser, createSystemAdminUser, createTestSession, expectRefusal } from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser, createTestTenant, type TestTenant } from './helpers';
import { paragraph, seedAttachment } from './yjs-helpers';

setTestConfig({ enabledAuthStrategies: ['passkey'] });

const TOKEN_TTL_MS = 90 * 1000;

/**
 * The relay trusts every claim of a Yjs token without asking the backend: a token names one entity the caller may
 * update, with the tenant and organization of its row, and lives 90 seconds. The route is tenant- and
 * organization-guarded and checks update on the row itself.
 */
describe.skipIf(appConfig.services.yjs.enabled === false)('Yjs token security', async () => {
  assumeMemberAttachmentPolicy({ read: 1, update: 'own', delete: 'own' });
  const call = await createAppClient();
  let owner: TestTenant;
  let other: TestTenant;
  let member: Awaited<ReturnType<typeof createOrgUser>>;
  let ownersAttachment: Awaited<ReturnType<typeof seedAttachment>>;
  let membersAttachment: Awaited<ReturnType<typeof seedAttachment>>;
  let otherTenantAttachment: Awaited<ReturnType<typeof seedAttachment>>;
  /** The row the probe module closes to collaborative editing, as a deadline closes a submission. */
  let closedId: string | undefined;
  /** A row of this name is closed too: a field a write may change together with the description. */
  const closedName = 'Closed';

  const tokenFor = (cookie: string, scope: { tenantId: string; organizationId: string }, entityId: string) =>
    call(getYjsToken, { path: scope, query: { entityType: 'attachment', entityId }, headers: { ...defaultHeaders, Cookie: cookie } });

  const ownScope = () => ({ tenantId: owner.tenantId, organizationId: owner.organization.id });

  beforeAll(async () => {
    owner = await createTestTenant(call, 'yjs-token-owner');
    other = await createTestTenant(call, 'yjs-token-other');
    member = await createOrgUser(call, owner.tenantId, owner.organization.id, 'yjs-token-member');
    const attachmentIn = (tenant: TestTenant, createdBy: string, members?: string[]) =>
      seedAttachment(tenant, { createdBy, description: paragraph('original'), members });
    ownersAttachment = await attachmentIn(owner, owner.user.id, [member.id]);
    membersAttachment = await attachmentIn(owner, member.id);
    otherTenantAttachment = await attachmentIn(other, other.user.id);

    defineBackendModule({
      name: 'yjs-editable-probe',
      owner: 'app',
      scope: ['backend'],
      description: 'Closes one attachment to collaborative editing',
      productEntity: 'attachment',
      yjsEditable: (_ctx, entity) => entity.id !== closedId && entity.name !== closedName,
    });
  });

  afterAll(async () => {
    for (const attachment of [ownersAttachment, membersAttachment, otherTenantAttachment]) await attachment.remove();
    await clearSecurityTestData();
  });

  it("signs the caller, the entity and its row's scope, for 90 seconds (positive control)", async () => {
    const before = Date.now();
    const { data, response } = await tokenFor(owner.sessionCookie, ownScope(), ownersAttachment.id);
    expect(response.status).toBe(200);

    // The relay's check: the public half of the backend's key, the only key the relay holds.
    const verified = verifyYjsToken((data as { token: string }).token, yjsTokenVerifyKey(testYjsTokenPublicKey));
    if (!verified.ok) throw new Error(`token did not verify: ${verified.reason}`);
    const { exp, ...claims } = verified.payload;
    expect(claims).toEqual({
      userId: owner.user.id,
      entityType: 'attachment',
      entityId: ownersAttachment.id,
      tenantId: owner.tenantId,
      organizationId: owner.organization.id,
    });
    expect(exp).toBeGreaterThanOrEqual(before + TOKEN_TTL_MS);
    expect(exp).toBeLessThanOrEqual(Date.now() + TOKEN_TTL_MS);

    // A member edits what they created.
    expect((await tokenFor(member.sessionCookie, ownScope(), membersAttachment.id)).response.status).toBe(200);
  });

  it('must not sign a token for an entity the caller may not update', async () => {
    // Members update their own attachments only ('own' in the permission config).
    const { data, error, response } = await tokenFor(member.sessionCookie, ownScope(), ownersAttachment.id);
    await expectRefusal({ response, error }, 403, 'forbidden');
    expect(data).toBeUndefined();
  });

  it('must not sign a token for a row its module closes to collaborative editing', async () => {
    closedId = ownersAttachment.id;
    try {
      const { error, response } = await tokenFor(owner.sessionCookie, ownScope(), ownersAttachment.id);
      await expectRefusal({ response, error }, 403, 'forbidden');
    } finally {
      closedId = undefined;
    }
  });

  it('must not write the description of a row its module closes to collaborative editing through the API either', async () => {
    const write = (ops: { name?: string; description?: string }) =>
      call(updateAttachment, {
        path: { ...ownScope(), attachmentId: ownersAttachment.id },
        body: { ops, stx: mockStxFor(...Object.keys(ops)) },
        headers: { ...defaultHeaders, Cookie: owner.sessionCookie },
      });
    const stored = (await ownersAttachment.read())?.description;
    closedId = ownersAttachment.id;
    try {
      const { error, response } = await write({ description: paragraph('past the deadline') });
      await expectRefusal({ response, error }, 403, 'forbidden');
      // Positive control: a write that leaves the description alone passes.
      expect((await write({ name: 'renamed' })).response.status).toBe(200);
    } finally {
      closedId = undefined;
    }
    expect((await ownersAttachment.read())?.description).toBe(stored);
  });

  it('must judge a description write on the row as stored, not on the fields the same write sets', async () => {
    const attachment = await seedAttachment(owner, { createdBy: owner.user.id, description: paragraph('original') });
    const write = (ops: { name: string; description: string }) =>
      call(updateAttachment, {
        path: { ...ownScope(), attachmentId: attachment.id },
        body: { ops, stx: mockStxFor('name', 'description') },
        headers: { ...defaultHeaders, Cookie: owner.sessionCookie },
      });
    const lastWords = paragraph('last words');
    try {
      // Open as stored: the write that closes it takes its description too.
      expect((await write({ name: closedName, description: lastWords })).response.status).toBe(200);
      expect((await attachment.read())?.description).toBe(lastWords);

      // Closed as stored: a write that reopens it in the same request is refused whole.
      const { error, response } = await write({ name: 'Reopened', description: paragraph('too late') });
      await expectRefusal({ response, error }, 403, 'forbidden');
      expect((await attachment.read())?.description).toBe(lastWords);
    } finally {
      await attachment.remove();
    }
  });

  it("must not sign a token for another tenant's entity", async () => {
    // Through that tenant's path, the tenant guard refuses.
    const viaTheirPath = await tokenFor(
      owner.sessionCookie,
      { tenantId: other.tenantId, organizationId: other.organization.id },
      otherTenantAttachment.id,
    );
    await expectRefusal(viaTheirPath, 403, 'forbidden');
    expect(viaTheirPath.data).toBeUndefined();

    // Through the caller's own path, the row is outside the request's scope and reads as missing.
    const viaOwnPath = await tokenFor(owner.sessionCookie, ownScope(), otherTenantAttachment.id);
    await expectRefusal(viaOwnPath, 404, 'not_found');
    expect(viaOwnPath.data).toBeUndefined();
  });

  it('must not sign a system admin a token the relay would refuse: collaboration confers no system-admin bypass', async () => {
    const admin = await createSystemAdminUser('yjs-token-sysadmin@security-test.com');
    const adminCookie = await createTestSession(admin);
    const { data, error, response } = await tokenFor(adminCookie, ownScope(), ownersAttachment.id);
    await expectRefusal({ response, error }, 403, 'forbidden');
    expect(data).toBeUndefined();

    // Positive control: a system admin whose membership grants update gets one, as the relay would accept.
    const member = await createOrganizationAdminUser('yjs-token-sysadmin-member@security-test.com', owner.organization.id, adminRole, owner.tenantId);
    await getAdminDb('yjs token test').insert(systemRolesTable).values({ id: member.id, userId: member.id, role: 'admin' });
    const memberCookie = await createTestSession(member);
    expect((await tokenFor(memberCookie, ownScope(), ownersAttachment.id)).response.status).toBe(200);
  });

  it('must not sign a token for an entity that does not exist', async () => {
    const { data, error, response } = await tokenFor(owner.sessionCookie, ownScope(), generateId());
    await expectRefusal({ response, error }, 404, 'not_found');
    expect(data).toBeUndefined();
  });
});
