// review:unreviewed

import { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { batchDeleteMembers, checkMemberInvite, getUser, inviteMembers, listInvitations, listMembers, listUsers, updateMembership } from 'sdk';
import { appConfig, type ChannelEntityType, type EntityRole, entityIdColumnKey, hierarchy, policyMatrix } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UserContext } from '#/core/context';
import { getSeedDb } from '#/db/db';
import { type ChannelListFilters, channelListQuery } from '#/modules/entities/channel-list-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { planInvites, toInviteOutcome } from '#/modules/memberships/operations/plan-invites';
import { organizationsTable } from '#/modules/organization/organization-db';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import { createSystemAdminUser, createTestOrganization, createTestSession, expectRejection, insertOrgMembership } from '../helpers';
import { readOpenApiDocument, readOperations } from '../openapi-document';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createFactorOrgUser, createOrgUser } from './helpers';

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
/** `reader` reads; `manager`, an organization admin with the same read of people, invites and manages members. */
interface Askers {
  reader: Session;
  manager: Session;
}

/** Operations with a `userId` or `memberUserId` parameter, except those for system admins alone. */
const operationsIdentifyingAPerson = async () =>
  (await readOperations()).flatMap(({ operation }) => {
    if (operation['x-guard']?.includes('sysAdminGuard')) return [];
    const parameters = (operation.parameters ?? []).flatMap((parameter) => ('name' in parameter ? [parameter.name] : []));
    return parameters.includes('userId') || parameters.includes('memberUserId') ? [String(operation.operationId)] : [];
  });

/** Each channel type's list that takes `memberUserId`: a get at the collection that the type's id follows in a path. */
const channelListsNamingAPerson = async () => {
  const { paths } = await readOpenApiDocument();
  return hierarchy.channelTypes.flatMap((channelType) =>
    Object.entries(paths).flatMap(([path, { get }]) => {
      const takesMember = get?.parameters?.some((parameter) => 'name' in parameter && parameter.name === 'memberUserId');
      const byId = `${path.slice(path.lastIndexOf('/'))}/{${entityIdColumnKey(channelType)}}`;
      return get && takesMember && Object.keys(paths).some((other) => other.endsWith(byId)) ? [{ operationId: String(get.operationId), path }] : [];
    }),
  );
};

/** A member whose role reads no one gets an outsider's response on every route that identifies a person. */
describe('who sees whom', async () => {
  const call = await createAppClient();
  const { apiApp } = await import('#/routes');
  const channelLists = await channelListsNamingAPerson();
  const db = getSeedDb();
  let org: { id: string };
  let target: Session;
  let created = 0;

  beforeAll(async () => {
    org = await createTestOrganization();
    target = await createOrgUser(org.id, 'visibility-target', memberRole);
  });

  afterAll(async () => await clearSecurityTestData());

  const headersOf = (asker: Session) => ({ ...defaultHeaders, Cookie: asker.sessionCookie });
  const orgPath = () => ({ organizationId: org.id });
  const channel = () => ({ channelId: org.id, channelType: 'organization' as const });
  /** A fresh member for a surface that changes or removes a member. */
  const newMember = () => createOrgUser(org.id, `visibility-member-${++created}`, memberRole);

  /** A channel list narrowed to the target's memberships, requested by path since its operation differs per channel type. */
  const listTargetChannels = (path: string, asker: Session) => {
    const url = path.replace('{organizationId}', org.id);
    return apiApp.request(`${url}?${new URLSearchParams({ memberUserId: target.id })}`, { headers: headersOf(asker) });
  };

  /** Every unseen person, missing or unrelated, gets this one rejection. */
  const rejected = async (result: Parameters<typeof expectRejection>[0], label: string) => {
    await expectRejection(result, 403, 'forbidden', label);
    return false;
  };

  /** Whether the asker finds or reaches the person, by operation; `lti-api-access.test.ts` covers `listLtiMembers`. */
  const surfaces: Record<string, (askers: Askers) => Promise<boolean>> = {
    listUsers: async ({ reader }) => {
      return dataOf(await call(listUsers, { query: {}, headers: headersOf(reader) })).results.some(({ id }) => id === target.id);
    },
    'listUsers search': async ({ reader }) => {
      return dataOf(await call(listUsers, { query: { q: 'visibility-target' }, headers: headersOf(reader) })).results.some(
        ({ id }) => id === target.id,
      );
    },
    getUser: async ({ reader }) => {
      const result = await call(getUser, { path: { userId: target.id }, headers: headersOf(reader) });
      return result.response.status === 200 || rejected(result, 'getUser');
    },
    ...Object.fromEntries(
      channelLists.map(({ operationId, path }) => [
        operationId,
        async ({ reader }: Askers) => {
          const response = await listTargetChannels(path, reader);
          return response.status === 200 || rejected(response, operationId);
        },
      ]),
    ),
    listMembers: async ({ reader }) => {
      const result = await call(listMembers, { path: orgPath(), query: channel(), headers: headersOf(reader) });
      if (result.response.status !== 200) return rejected(result, 'listMembers');
      return dataOf(result).results.some(({ id }) => id === target.id);
    },
    listInvitations: async ({ manager }) => {
      const result = await call(listInvitations, { path: orgPath(), query: channel(), headers: headersOf(manager) });
      return result.response.status === 200 || rejected(result, 'listInvitations');
    },
    checkMemberInvite: async ({ manager }) => {
      const body = { emails: [`visibility-invitee-${++created}@security-test.com`] };
      const result = await call(checkMemberInvite, { path: orgPath(), query: channel(), body, headers: headersOf(manager) });
      return result.response.status === 200 || rejected(result, 'checkMemberInvite');
    },
    inviteMembers: async ({ manager }) => {
      const body = { emails: [`visibility-invitee-${++created}@security-test.com`], role: memberRole };
      const result = await call(inviteMembers, { path: orgPath(), query: channel(), body, headers: headersOf(manager) });
      return result.response.status === 200 || rejected(result, 'inviteMembers');
    },
    batchDeleteMembers: async ({ manager }) => {
      const member = await newMember();
      const body = { ids: [member.id] };
      const result = await call(batchDeleteMembers, { path: orgPath(), query: channel(), body, headers: headersOf(manager) });
      if (result.response.status !== 200) return rejected(result, 'batchDeleteMembers');
      return !dataOf(result).rejectedIds.includes(member.id);
    },
    updateMembership: async ({ manager }) => {
      const member = await newMember();
      const [membership] = await db.select({ id: membershipsTable.id }).from(membershipsTable).where(eq(membershipsTable.userId, member.id));
      const path = { ...orgPath(), membershipId: membership?.id ?? '' };
      const result = await call(updateMembership, { path, body: { role: adminRole }, headers: headersOf(manager) });
      return result.response.status === 200 || rejected(result, 'updateMembership');
    },
  };

  it('covers every operation that identifies a person: a new one is examined here before it ships', async () => {
    const identifying = await operationsIdentifyingAPerson();
    // Known operations must appear: an empty list cannot pass for full coverage.
    expect(identifying).toEqual(expect.arrayContaining(['getUser', 'listOrganizations']));
    expect(Object.keys(surfaces)).toEqual(expect.arrayContaining(identifying));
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
        reader: await createOrgUser(org.id, `visibility-reader-${read}`, memberRole),
        manager: await createFactorOrgUser(org.id, `visibility-manager-${read}`, adminRole),
      };
    });

    it.each(Object.keys(surfaces))(`%s: ${sees ? 'finds' : 'never finds'} another member`, async (surface) => {
      expect(await surfaces[surface]?.(askers)).toBe(sees);
    });

    it('always finds themself', async () => {
      const { reader } = askers;
      const listed = dataOf(await call(listUsers, { query: {}, headers: headersOf(reader) }));
      expect(listed.results.map(({ id }) => id)).toContain(reader.id);
      expect((await call(getUser, { path: { userId: reader.id }, headers: headersOf(reader) })).response.status).toBe(200);
    });
  });

  describe('a system admin with no membership', () => {
    assumePeopleRead(memberRole, 0);
    assumePeopleRead(adminRole, 0);
    let askers: Askers;

    beforeAll(async () => {
      const admin = await createSystemAdminUser('visibility-sysadmin@security-test.com');
      const session = { id: admin.id, sessionCookie: await createTestSession(admin) };
      askers = { reader: session, manager: session };
    });

    // The users table keeps the system role's reach; inside the organization the admin acts only as a member.
    const systemSurfaces = ['listUsers', 'listUsers search', 'getUser'];
    const channelListIds = channelLists.map(({ operationId }) => operationId);
    const otherSurfaces = Object.keys(surfaces).filter((surface) => !channelListIds.includes(surface));

    it.each(otherSurfaces)('%s: finds every member only through the users table', async (surface) => {
      expect(await surfaces[surface]?.(askers)).toBe(systemSurfaces.includes(surface));
    });

    // The admin sees every account: the list returns 200 where a member without that read gets a 403, and it holds no channel.
    it.each(channelLists)('$operationId: lists no channel of a member', async ({ path }) => {
      const response = await listTargetChannels(path, askers.reader);
      expect(response.status).toBe(200);
      expect(z.object({ results: z.array(z.unknown()) }).parse(await response.json()).results).toEqual([]);
    });
  });
});

/** An instant join reveals a membership: a member the inviter cannot see gets an outsider's invite plan. */
describe('the invite plan of a member the inviter does not see', async () => {
  const db = getSeedDb();
  let org: { id: string };
  let inviter: Session & { email: string };
  let member: { email: string };
  let outsider: { email: string };

  beforeAll(async () => {
    org = await createTestOrganization();
    const elsewhere = await createTestOrganization();
    inviter = await createOrgUser(org.id, 'plan-inviter', memberRole);
    member = await createOrgUser(org.id, 'plan-member', memberRole);
    outsider = await createOrgUser(elsewhere.id, 'plan-outsider', memberRole);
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
      draft: false,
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

    it('responds and plans for the member exactly as for the outsider', async () => {
      const [forMember, forOutsider] = await plan();
      expect(forMember?.kind).toBe('invite');
      expect(forMember).toEqual(forOutsider);
    });
  });
});

// Bug: the list asked only whether the caller sees the person somewhere in the organization, and returned each channel they read
// that has the person as a member. Two organizations stand in for two channels of one: the template has none below it.
describe("a channel list narrowed to another person's memberships", () => {
  assumePeopleRead(memberRole, 0);
  assumePeopleRead(adminRole, 1);
  afterAll(async () => await clearSecurityTestData());

  it('must not list a channel the caller reads without reading its people', async () => {
    const db = getSeedDb();
    const [hidden, seen] = [await createTestOrganization(), await createTestOrganization()];
    const caller = await createOrgUser(hidden.id, 'narrowed-caller', memberRole);
    await insertOrgMembership(caller.id, seen, { role: adminRole, displayOrder: 2 });
    const target = await createOrgUser(hidden.id, 'narrowed-target', memberRole);
    await insertOrgMembership(target.id, seen, { role: memberRole, displayOrder: 2 });

    const bindings = await db.select().from(membershipsTable).where(eq(membershipsTable.userId, caller.id));
    // Cast: the variables of a user route that the query reads.
    const ctx = {
      var: { db, user: { id: caller.id }, memberships: bindings, actor: { id: caller.id, bindings, scopes: null } },
    } as unknown as UserContext;
    const listed = async (narrowing: ChannelListFilters) =>
      (
        await db
          .select({ id: organizationsTable.id })
          .from(organizationsTable)
          .where(channelListQuery(ctx, 'organization', narrowing).where)
      ).map(({ id }) => id);

    const organizationIds = [hidden.id, seen.id];
    expect(await listed({ readsAs: 'member', memberUserId: target.id, organizationIds })).toEqual([seen.id]);
    // Positive control: the caller reads both channels.
    expect((await listed({ readsAs: 'own', channelIds: organizationIds })).sort()).toEqual(organizationIds.sort());
  });
});
