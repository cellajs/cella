// review:unreviewed

import { eq } from 'drizzle-orm';
import {
  batchDeleteMembers,
  checkMemberInvite,
  getUser,
  inviteMembers,
  listInvitations,
  listMembers,
  listOrganizations,
  listUsers,
  updateMembership,
} from 'sdk';
import { appConfig, type ChannelEntityType, type EntityRole, policyMatrix } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getSeedDb } from '#/db/db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { planInvites, toInviteOutcome } from '#/modules/memberships/operations/plan-invites';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, expectRefusal } from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createOrgUser } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });
overrideConfig(appConfig.has, { userProfiles: true });

/** Sets whether `role` reads the organization's people for one suite, overriding the app's configured matrix. */
const assumePeopleRead = (role: EntityRole, read: 0 | 1) => {
  let configured: typeof policyMatrix.user;
  beforeAll(() => {
    configured = policyMatrix.user;
    const entries = (configured ?? []).filter((entry) => !(entry.channelType === 'organization' && entry.role === role));
    const cells = { create: 0, read, update: 0, delete: 0 } as const;
    policyMatrix.user = [...entries, { channelType: 'organization', role, permissions: cells }];
  });
  afterAll(() => {
    if (configured) policyMatrix.user = configured;
    else delete policyMatrix.user;
  });
};

interface Session {
  id: string;
  sessionCookie: string;
}
interface Listed {
  results: { id: string }[];
}
/** `viewer` reads; `manager`, an organization admin with the same read of people, invites and manages members. */
interface Askers {
  viewer: Session;
  manager: Session;
}

const httpMethods = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** Operations with a `userId` or `memberUserId` parameter, except those for system admins alone. */
const operationsNamingAPerson = async () => {
  const { baseApp } = await import('#/routes');
  const { paths = {} } = baseApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'people', version: '0' } });
  return Object.values(paths).flatMap((item) =>
    httpMethods.flatMap((method) => {
      const operation = item[method];
      if (!operation || ((operation['x-guard'] as string[] | undefined) ?? []).includes('sysAdminGuard')) return [];
      const parameters = (operation.parameters ?? []).flatMap((parameter) => ('name' in parameter ? [parameter.name] : []));
      return parameters.includes('userId') || parameters.includes('memberUserId') ? [String(operation.operationId)] : [];
    }),
  );
};

/** A member whose role reads no one gets an outsider's answer on every route that names a person. */
describe('who sees whom', async () => {
  const call = await createAppClient();
  const db = getSeedDb();
  let org: { id: string; tenantId: string };
  let target: Session;
  let created = 0;

  beforeAll(async () => {
    org = await createTestOrganization();
    target = await createOrgUser(call, org.tenantId, org.id, 'visibility-target', memberRole);
  });

  afterAll(async () => await clearSecurityTestData());

  const headersOf = (asker: Session) => ({ ...defaultHeaders, Cookie: asker.sessionCookie });
  const orgPath = () => ({ tenantId: org.tenantId, organizationId: org.id });
  const channel = () => ({ channelId: org.id, channelType: 'organization' as const });
  /** A fresh member for a surface that changes or removes a member. */
  const newMember = () => createOrgUser(call, org.tenantId, org.id, `visibility-member-${++created}`, memberRole);

  /** Every unseen person, missing or unrelated, gets this one refusal. */
  const refused = async (answer: Parameters<typeof expectRefusal>[0], label: string) => {
    await expectRefusal(answer, 403, 'forbidden', label);
    return false;
  };

  /** Whether the asker finds or reaches the person, by operation; `lti-api-access.test.ts` covers `listLtiMembers`. */
  const surfaces: Record<string, (askers: Askers) => Promise<boolean>> = {
    listUsers: async ({ viewer }) => {
      const { data } = await call(listUsers, { query: {}, headers: headersOf(viewer) });
      return (data as Listed).results.some(({ id }) => id === target.id);
    },
    'listUsers search': async ({ viewer }) => {
      const { data } = await call(listUsers, { query: { q: 'visibility-target' }, headers: headersOf(viewer) });
      return (data as Listed).results.some(({ id }) => id === target.id);
    },
    getUser: async ({ viewer }) => {
      const answer = await call(getUser, { path: { userId: target.id }, headers: headersOf(viewer) });
      return answer.response.status === 200 || refused(answer, 'getUser');
    },
    listOrganizations: async ({ viewer }) => {
      const answer = await call(listOrganizations, { query: { memberUserId: target.id }, headers: headersOf(viewer) });
      return answer.response.status === 200 || refused(answer, 'listOrganizations');
    },
    listMembers: async ({ viewer }) => {
      const answer = await call(listMembers, { path: orgPath(), query: channel(), headers: headersOf(viewer) });
      if (answer.response.status !== 200) return refused(answer, 'listMembers');
      return (answer.data as Listed).results.some(({ id }) => id === target.id);
    },
    listInvitations: async ({ manager }) => {
      const answer = await call(listInvitations, { path: orgPath(), query: channel(), headers: headersOf(manager) });
      return answer.response.status === 200 || refused(answer, 'listInvitations');
    },
    checkMemberInvite: async ({ manager }) => {
      const body = { emails: [`visibility-invitee-${++created}@security-test.com`] };
      const answer = await call(checkMemberInvite, { path: orgPath(), query: channel(), body, headers: headersOf(manager) });
      return answer.response.status === 200 || refused(answer, 'checkMemberInvite');
    },
    inviteMembers: async ({ manager }) => {
      const body = { emails: [`visibility-invitee-${++created}@security-test.com`], role: memberRole };
      const answer = await call(inviteMembers, { path: orgPath(), query: channel(), body, headers: headersOf(manager) });
      return answer.response.status === 200 || refused(answer, 'inviteMembers');
    },
    batchDeleteMembers: async ({ manager }) => {
      const member = await newMember();
      const body = { ids: [member.id] };
      const answer = await call(batchDeleteMembers, { path: orgPath(), query: channel(), body, headers: headersOf(manager) });
      if (answer.response.status !== 200) return refused(answer, 'batchDeleteMembers');
      return !(answer.data as { refusedIds: string[] }).refusedIds.includes(member.id);
    },
    updateMembership: async ({ manager }) => {
      const member = await newMember();
      const [membership] = await db.select({ id: membershipsTable.id }).from(membershipsTable).where(eq(membershipsTable.userId, member.id));
      const path = { ...orgPath(), membershipId: membership?.id ?? '' };
      const answer = await call(updateMembership, { path, body: { role: adminRole }, headers: headersOf(manager) });
      return answer.response.status === 200 || refused(answer, 'updateMembership');
    },
  };

  it('covers every operation that names a person: a new one is examined here before it ships', async () => {
    const naming = await operationsNamingAPerson();
    // Known operations must appear: an empty list cannot pass for full coverage.
    expect(naming).toEqual(expect.arrayContaining(['getUser', 'listOrganizations']));
    expect(Object.keys(surfaces)).toEqual(expect.arrayContaining(naming));
  });

  describe.each([
    { label: 'a member whose role reads people', read: 1 as const, sees: true },
    { label: 'a member whose role reads no one', read: 0 as const, sees: false },
  ])('$label', ({ read, sees }) => {
    assumePeopleRead(memberRole, read);
    assumePeopleRead(adminRole, read);
    let askers: Askers;

    beforeAll(async () => {
      askers = {
        viewer: await createOrgUser(call, org.tenantId, org.id, `visibility-viewer-${read}`, memberRole),
        manager: await createOrgUser(call, org.tenantId, org.id, `visibility-manager-${read}`, adminRole),
      };
    });

    it.each(Object.keys(surfaces))(`%s: ${sees ? 'finds' : 'never finds'} another member`, async (surface) => {
      expect(await surfaces[surface]?.(askers)).toBe(sees);
    });

    it('always finds themself', async () => {
      const { viewer } = askers;
      const { data } = await call(listUsers, { query: {}, headers: headersOf(viewer) });
      expect((data as Listed).results.map(({ id }) => id)).toContain(viewer.id);
      expect((await call(getUser, { path: { userId: viewer.id }, headers: headersOf(viewer) })).response.status).toBe(200);
    });
  });

  describe('a system admin with no membership', () => {
    assumePeopleRead(memberRole, 0);
    assumePeopleRead(adminRole, 0);
    let askers: Askers;

    beforeAll(async () => {
      const admin = await createSystemAdminUser('visibility-sysadmin@security-test.com');
      const session = { id: admin.id, sessionCookie: await createTestSession(admin) };
      askers = { viewer: session, manager: session };
    });

    // The users table keeps the system role's reach; inside the organization the admin acts only as a member.
    const systemSurfaces = ['listUsers', 'listUsers search', 'getUser', 'listOrganizations'];

    it.each(Object.keys(surfaces))('%s: finds every member only through the users table', async (surface) => {
      expect(await surfaces[surface]?.(askers)).toBe(systemSurfaces.includes(surface));
    });
  });
});

/** An instant join reveals a membership: a member the inviter cannot see gets an outsider's invite plan. */
describe('the invite plan of a member the inviter does not see', async () => {
  const call = await createAppClient();
  const db = getSeedDb();
  let org: { id: string; tenantId: string };
  let inviter: Session & { email: string };
  let member: { email: string };
  let outsider: { email: string };

  beforeAll(async () => {
    org = await createTestOrganization();
    const elsewhere = await createTestOrganization();
    inviter = await createOrgUser(call, org.tenantId, org.id, 'plan-inviter', memberRole);
    member = await createOrgUser(call, org.tenantId, org.id, 'plan-member', memberRole);
    outsider = await createOrgUser(call, elsewhere.tenantId, elsewhere.id, 'plan-outsider', memberRole);
  });

  afterAll(async () => await clearSecurityTestData());

  // Stands in for a channel below the organization, which the template lacks; the plan reads only the type.
  const belowOrganization = 'below-organization' as ChannelEntityType;

  const plan = async () => {
    const bindings = await db.select().from(membershipsTable).where(eq(membershipsTable.userId, inviter.id));
    const ctx = { var: { db, organizationId: org.id, user: { email: inviter.email }, actor: { id: inviter.id, bindings, scopes: null } } };
    const planned = await planInvites(ctx, {
      emails: [member.email, outsider.email],
      entity: { id: generateId() },
      channelType: belowOrganization,
      held: false,
    });
    return planned.map((item) => ({ ...toInviteOutcome(item), email: undefined, kind: item.outcome, keys: Object.keys(item).sort() }));
  };

  describe('the inviter reads people', () => {
    assumePeopleRead(memberRole, 1);

    it('adds the member at once and invites the outsider', async () => {
      const [forMember, forOutsider] = await plan();
      expect(forMember?.kind).toBe('add');
      expect(forOutsider?.kind).toBe('invite');
    });
  });

  describe('the inviter reads no one', () => {
    assumePeopleRead(memberRole, 0);

    it('answers and plans for the member exactly as for the outsider', async () => {
      const [forMember, forOutsider] = await plan();
      expect(forMember?.kind).toBe('invite');
      expect(forMember).toEqual(forOutsider);
    });
  });
});
