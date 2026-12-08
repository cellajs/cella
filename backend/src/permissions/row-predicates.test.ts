import { or, sql } from 'drizzle-orm';
import { pgTable, varchar } from 'drizzle-orm/pg-core';
import {
  type Access,
  appConfig,
  type ChannelEntityType,
  checkAccess,
  type EntityHierarchy,
  type EntityRole,
  hierarchy,
  type PolicyCellInput,
  type PolicyMatrix,
  type ProductEntityType,
  type SubjectForPermission,
  toColumnName,
} from 'shared';
import type { PermissionRowData } from 'shared/sync/permission-row-data';
import {
  type DeepChannelType,
  deepChannelRoles,
  deepElevatedHierarchy,
  deepReadPolicies as deepPolicies,
  deepSubtreeHierarchy,
} from 'shared/testing/deep-fixture';
import { configurePolicyMatrix, getAllDecisions, inRoleOrder } from 'shared/testing/policies';
import { liveRowColumns } from 'shared/testing/unbound-columns';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getSeedDb } from '#/db/db';
import { canReceiveProductEvent } from '#/modules/entities/helpers/dispatch-to-stream';
import type { StreamProductEvent } from '#/modules/entities/stream/types';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { mockMembershipBase } from '#/modules/memberships/memberships-mocks';
import { type CollectionReadFilter, resolveCollectionReadFilter } from './collection-scope';
import { buildCollectionReadWhere, buildOwnDraftsWhere } from './row-predicates';
import { actorMembership } from './tests/actor-membership';

const seedDb = getSeedDb();

// attachment's ancestor chain, most-specific → root. raak: [project, organization]; cella: [organization].
const chain = hierarchy.getOrderedAncestors('attachment') as ChannelEntityType[];
const root = chain[chain.length - 1]; // organization (the collection is scoped to one root instance)
const homeType = chain.length > 1 ? chain[0] : null; // narrowable home-channel, null on an org-only app
const rootId = 'org1';
const homeInstances = homeType ? ['s1', 's2', 's3'] : []; // home-channel instance ids (empty when there is no home-channel)

// Home-channel id column, derived from config. Null on an org-only app, where the read is org-wide.
const homeIdKey = homeType ? appConfig.entityIdColumnKeys[homeType] : null; // 'projectId' | null
const homeColumnName = homeIdKey ? toColumnName(homeIdKey) : null; // 'project_id' | null

// Root id column: home-scoped grants compile against it, so the scratch table carries it.
const rootIdKey = appConfig.entityIdColumnKeys[root];
const rootColumnName = toColumnName(rootIdKey);

// Where attachments can be drafts, each row comes published and as a draft, which only its author's single read holds.
const drafts = hierarchy.canDraft('attachment');
const publishedStates: (string | null)[] = drafts ? ['2026-07-06T12:00:00Z', null] : ['2026-07-06T12:00:00Z'];

/** Scratch table (real Postgres, admin connection): the minimal shape of a product table. */
const baseColumns = {
  id: varchar('id').primaryKey(),
  createdBy: varchar('created_by'),
  ...(drafts && { publishedAt: varchar('published_at') }),
  [rootIdKey]: varchar(rootColumnName).notNull(),
  // Intermediate nullable ancestors (always null here, rows home at homeType or root), so the
  // compiled scope conditions of elevated intermediate-channel grants find their columns.
  ...Object.fromEntries(
    chain
      .filter((channelType) => channelType !== root && channelType !== homeType)
      .map((channelType) => {
        const idKey = appConfig.entityIdColumnKeys[channelType];
        return [idKey, varchar(toColumnName(idKey))];
      }),
  ),
};
const parityTable = pgTable(
  'test_permission_parity_rows',
  homeIdKey && homeColumnName ? { ...baseColumns, [homeIdKey]: varchar(homeColumnName).notNull() } : baseColumns,
);

const users = ['u1', 'u2'] as const;

interface ParityRow {
  id: string;
  homeChannelId: string | null;
  createdBy: string | null;
  publishedAt: string | null;
}

/** Fixed row set: every home-channel (or the single org) × creator. */
const homeSlots: (string | null)[] = homeType ? homeInstances : [null];
const parityRows: ParityRow[] = homeSlots.flatMap((homeChannelId) =>
  [...users, null].flatMap((createdBy) =>
    publishedStates.map((publishedAt) => ({
      id: `${homeChannelId ?? 'root'}:${createdBy ?? 'nobody'}${publishedAt ? '' : ':draft'}`,
      homeChannelId,
      createdBy,
      publishedAt,
    })),
  ),
);

/** Deterministic PRNG (mulberry32) so failures reproduce exactly. */
const mulberry32 = (seed: number) => {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pick = <T>(random: () => number, values: readonly T[]): T => {
  const value = values[Math.floor(random() * values.length)];
  if (value === undefined) throw new Error('pick: empty values');
  return value;
};

/** Random read policy value; other actions stay denied (only `read` matters here). */
const randomReadValue = (random: () => number): PolicyCellInput => pick(random, [0, 1, 'own'] as const);

/** Policies for `attachment` with random read cells for every channel × role in the real chain. */
const randomPolicies = (random: () => number): PolicyMatrix =>
  configurePolicyMatrix(appConfig.entityTypes, ({ entityType, channels }) => {
    if (entityType !== 'attachment') return;
    const builders = channels as unknown as Record<string, Record<string, (perms: { read: PolicyCellInput }) => void>>;
    for (const ctx of chain) {
      const roles = hierarchy.getRoles(ctx);
      const cells = inRoleOrder(
        roles.map(() => randomReadValue(random)),
        false,
      );
      for (const [i, role] of roles.entries()) builders[ctx][role]({ read: cells[i] });
    }
  });

interface Scenario {
  policies: PolicyMatrix;
  memberships: MembershipBaseModel[];
  userId: string | undefined;
  isSystemAdmin: boolean;
}

const scenarioAccess = (scenario: Scenario): Access<MembershipBaseModel> =>
  scenario.userId === undefined
    ? { visitor: true }
    : { actorId: scenario.userId, isSystemAdmin: scenario.isSystemAdmin, memberships: scenario.memberships, scopes: null };

const membership = (channelType: ChannelEntityType, channelId: string, role: EntityRole): MembershipBaseModel =>
  mockMembershipBase(`mem-${channelType}-${channelId}-${role}`, {
    channelType,
    channelId,
    userId: 'actor',
    role,
    channelIds: { organizationId: rootId },
  });

const randomScenario = (random: () => number): Scenario => {
  const anonymous = random() < 0.1;
  if (anonymous) {
    return {
      policies: randomPolicies(random),
      memberships: [],
      userId: undefined,
      // The actor union makes an anonymous system administrator unrepresentable.
      isSystemAdmin: false,
    };
  }

  const memberships: MembershipBaseModel[] = [];
  if (random() < 0.4) memberships.push(membership(root, rootId, pick(random, hierarchy.getRoles(root))));
  if (homeType) {
    for (const subId of homeInstances) {
      if (random() < 0.4) memberships.push(membership(homeType, subId, pick(random, hierarchy.getRoles(homeType))));
    }
  }
  return {
    policies: randomPolicies(random),
    memberships,
    userId: pick(random, users),
    // System administrators may have no membership; collection access must still match row access.
    isSystemAdmin: random() < 0.15,
  };
};

const rowSubject = (row: ParityRow): SubjectForPermission => ({
  entityType: 'attachment',
  id: row.id,
  createdBy: row.createdBy,
  channelIds: { [root]: rootId, ...(homeType && row.homeChannelId !== null ? { [homeType]: row.homeChannelId } : {}) },
  // Row data every row-derived rule reads: `'own'` via createdBy, and no host.
  row: { createdBy: row.createdBy, ...liveRowColumns('attachment'), publishedAt: row.publishedAt },
});

/** Path 1: the engine's per-row read decision. */
const engineReadableIds = (scenario: Scenario): Set<string> => {
  const readable = new Set<string>();
  for (const row of parityRows) {
    const { can } = getAllDecisions(scenario.policies, scenario.memberships, rowSubject(row), {
      actorId: scenario.userId,
      isSystemAdmin: scenario.isSystemAdmin,
    });
    if (can.read) readable.add(row.id);
  }
  return readable;
};

/** What the engine reads of a filter in SQL: the list's rows and the actor's own drafts beside them. */
const engineRowsWhere = (filter: CollectionReadFilter, access: Access) =>
  or(buildCollectionReadWhere(filter, parityTable, access, rootId), buildOwnDraftsWhere(filter, parityTable, access, rootId));

/** Path 2: the compiled SQL predicate executed against Postgres. */
const sqlReadableIds = async (scenario: Scenario): Promise<Set<string>> => {
  const access = scenarioAccess(scenario);
  const filter = resolveCollectionReadFilter(access, 'attachment', rootId, undefined, { policies: scenario.policies });
  const where = engineRowsWhere(filter, access);
  const rows = await seedDb.select({ id: parityTable.id }).from(parityTable).where(where);
  return new Set(rows.map((r) => r.id));
};

beforeAll(async () => {
  await seedDb.execute(sql`drop table if exists test_permission_parity_rows`);
  // Intermediate nullable ancestor columns follow the chain (see baseColumns above).
  const intermediateColumnsDdl = chain
    .filter((channelType) => channelType !== root && channelType !== homeType)
    .map((channelType) => `,\n      ${toColumnName(appConfig.entityIdColumnKeys[channelType])} varchar`)
    .join('');
  await seedDb.execute(
    sql.raw(`
    create table test_permission_parity_rows (
      id varchar primary key,
      created_by varchar,${drafts ? '\n      published_at varchar,' : ''}
      ${rootColumnName} varchar not null${homeColumnName ? `,\n      ${homeColumnName} varchar not null` : ''}${intermediateColumnsDdl}
    )
  `),
  );
  const values = parityRows.map((r) => ({
    id: r.id,
    createdBy: r.createdBy,
    ...(drafts && { publishedAt: r.publishedAt }),
    [rootIdKey]: rootId,
    ...(homeIdKey && r.homeChannelId !== null ? { [homeIdKey]: r.homeChannelId } : {}),
  }));
  await seedDb.insert(parityTable).values(values as (typeof parityTable.$inferInsert)[]);
});

afterAll(async () => {
  await seedDb.execute(sql`drop table if exists test_permission_parity_rows`);
});

describe('row-condition parity: engine check ⊆⊇ compiled SQL', () => {
  it('agrees on every row across random policies, memberships and actors', async () => {
    const random = mulberry32(0xa11ce);

    for (let i = 0; i < 250; i++) {
      const scenario = randomScenario(random);
      const label = `seed 0xa11ce scenario ${i} (memberships: ${scenario.memberships
        .map((m) => `${m.channelType}:${m.channelId}:${m.role}`)
        .join(', ')}; user: ${scenario.userId ?? 'anonymous'}; sysadmin: ${scenario.isSystemAdmin})`;

      // Engine ⊆⊇ SQL: identical readable row sets.
      const fromEngine = engineReadableIds(scenario);
      const fromSql = await sqlReadableIds(scenario);
      expect(fromSql, label).toEqual(fromEngine);
    }
  });

  // Explicit home-channel narrowing needs a nested channel, so an org-only app has nothing to narrow into.
  describe.runIf(homeType !== null)('home-channel narrowing', () => {
    it('explicitly requested home-channel narrows conditional scopes the same way', async () => {
      const random = mulberry32(0xbee5);

      for (let i = 0; i < 100; i++) {
        const scenario = randomScenario(random);
        const requestedHomeChannel = pick(random, homeInstances);

        const access = scenarioAccess(scenario);
        let filter: ReturnType<typeof resolveCollectionReadFilter>;
        try {
          filter = resolveCollectionReadFilter(
            access,
            'attachment',
            rootId,
            { homeChannelId: requestedHomeChannel },
            { policies: scenario.policies },
          );
        } catch {
          // 404: no scope at all for the requested home-channel, so the engine must read no row of it.
          const fromEngine = engineReadableIds(scenario);
          for (const row of parityRows.filter((r) => r.homeChannelId === requestedHomeChannel)) {
            expect(fromEngine.has(row.id), `seed 0xbee5 scenario ${i} row ${row.id}`).toBe(false);
          }
          continue;
        }

        const where = engineRowsWhere(filter, access);
        const fromSqlAll = new Set((await seedDb.select({ id: parityTable.id }).from(parityTable).where(where)).map((r) => r.id));

        // Narrowed SQL result == engine-readable rows of the requested home-channel.
        const fromEngine = engineReadableIds(scenario);
        const expected = new Set(parityRows.filter((r) => r.homeChannelId === requestedHomeChannel && fromEngine.has(r.id)).map((r) => r.id));
        expect(fromSqlAll, `seed 0xbee5 scenario ${i} home-channel ${requestedHomeChannel}`).toEqual(expected);
      }
    });
  });
});

// The shared deep fixture exercises intermediate ancestor grants; engine and scope compiler both take its hierarchy.
const deepItem = 'item' as unknown as ProductEntityType;

// Column keys follow the `${channelType}Id` fallback `buildCollectionReadWhere` uses for levels absent from `appConfig.entityIdColumnKeys`.
const deepParityTable = pgTable('test_permission_parity_deep_rows', {
  id: varchar('id').primaryKey(),
  organizationId: varchar('organization_id').notNull(),
  courseId: varchar('course_id'),
  courseSectionId: varchar('course_section_id'),
  projectId: varchar('project_id'),
  createdBy: varchar('created_by'),
});

interface DeepParityRow {
  id: string;
  organizationId: string;
  courseId: string | null;
  courseSectionId: string | null;
  projectId: string | null;
  createdBy: string | null;
}

/** Placements across all four depths; p1 sits under s1/c1, p2 under c2, p3 is org-level. */
const deepPlacements = [
  { key: 'org', courseId: null, courseSectionId: null, projectId: null },
  { key: 'c1', courseId: 'c1', courseSectionId: null, projectId: null },
  { key: 's1', courseId: 'c1', courseSectionId: 's1', projectId: null },
  { key: 'p1', courseId: 'c1', courseSectionId: 's1', projectId: 'p1' },
  { key: 'p2', courseId: 'c2', courseSectionId: null, projectId: 'p2' },
  { key: 'p3', courseId: null, courseSectionId: null, projectId: 'p3' },
] as const;

/** Fixed row set: every placement × creator. */
const deepRows: DeepParityRow[] = [...users, null].flatMap((createdBy) =>
  deepPlacements.map((placement) => ({
    id: `${createdBy ?? 'nobody'}:${placement.key}`,
    organizationId: rootId,
    courseId: placement.courseId,
    courseSectionId: placement.courseSectionId,
    projectId: placement.projectId,
    createdBy,
  })),
);

/** A row of another organization, seeded beside `deepRows`: no read of `rootId` returns it. */
const foreignDeepRow: DeepParityRow = {
  id: 'u1:other-org',
  organizationId: 'org-other',
  courseId: null,
  courseSectionId: null,
  projectId: null,
  createdBy: 'u1',
};

const deepMembership = (channelType: DeepChannelType, channelId: string, role: string) => actorMembership(channelType, channelId, role, rootId);

interface DeepScenario {
  policies: PolicyMatrix;
  memberships: MembershipBaseModel[];
  userId: string | undefined;
  /** `item` by default; `user` reads the rows as membership rows, whose people a role sees. */
  entityType?: ProductEntityType | 'user';
}

/** An anonymous scenario holds no memberships, as the `Access` union has it. A `user` cell is 0 or 1 alone. */
const randomDeepScenario = (random: () => number, entityType: ProductEntityType | 'user' = deepItem): DeepScenario => {
  const memberships: MembershipBaseModel[] = [];
  if (random() < 0.5) memberships.push(deepMembership('organization', rootId, pick(random, deepChannelRoles.organization)));
  if (random() < 0.5) memberships.push(deepMembership('course', 'c1', pick(random, deepChannelRoles.course)));
  if (random() < 0.3) memberships.push(deepMembership('course', 'c2', pick(random, deepChannelRoles.course)));
  if (random() < 0.5) memberships.push(deepMembership('courseSection', 's1', pick(random, deepChannelRoles.courseSection)));
  if (random() < 0.5) memberships.push(deepMembership('project', 'p1', pick(random, deepChannelRoles.project)));
  if (random() < 0.3) memberships.push(deepMembership('project', 'p3', pick(random, deepChannelRoles.project)));
  const readValue = () => (entityType === 'user' ? pick(random, [0, 1] as const) : randomReadValue(random));
  const roleCells = new Map<string, PolicyCellInput | undefined>(
    Object.entries(deepChannelRoles).flatMap(([channelType, roles]) => {
      const cells = inRoleOrder(roles.map(readValue), entityType === 'user');
      return roles.map((role, i) => [`${channelType}:${role}`, cells[i]] as const);
    }),
  );
  const policies = deepPolicies(
    (channelType, role) => roleCells.get(`${channelType}:${role}`) ?? 0,
    undefined,
    entityType === 'user' ? 'user' : 'item',
  );
  const userId = random() < 0.9 ? pick(random, users) : undefined;
  return { policies, memberships: userId === undefined ? [] : memberships, userId, entityType };
};

const deepRowSubject = (row: DeepParityRow, entityType: ProductEntityType | 'user' = deepItem): SubjectForPermission =>
  ({
    entityType,
    id: row.id,
    createdBy: row.createdBy,
    channelIds: { organization: rootId, course: row.courseId, courseSection: row.courseSectionId, project: row.projectId },
  }) as unknown as SubjectForPermission;

const deepEngineReadableIds = (scenario: DeepScenario, deepHierarchy: EntityHierarchy): Set<string> => {
  const readable = new Set<string>();
  for (const row of deepRows) {
    const { can } = getAllDecisions(scenario.policies, scenario.memberships, deepRowSubject(row, scenario.entityType), {
      actorId: scenario.userId,
      hierarchy: deepHierarchy,
    });
    if (can.read) readable.add(row.id);
  }
  return readable;
};

/** The deep scenario's access. Deep chains exercise scope, not the admin bypass. */
const deepAccess = (scenario: DeepScenario): Access<MembershipBaseModel> =>
  scenario.userId === undefined
    ? { visitor: true }
    : { actorId: scenario.userId, isSystemAdmin: false, memberships: scenario.memberships, scopes: null };

const deepSqlReadableIds = async (scenario: DeepScenario, deepHierarchy: EntityHierarchy): Promise<Set<string>> => {
  const access = deepAccess(scenario);
  const filter = resolveCollectionReadFilter(access, scenario.entityType ?? deepItem, rootId, undefined, {
    policies: scenario.policies,
    hierarchy: deepHierarchy,
  });
  const where = buildCollectionReadWhere(filter, deepParityTable, access, rootId);
  const rows = await seedDb.select({ id: deepParityTable.id }).from(deepParityTable).where(where);
  return new Set(rows.map((r) => r.id));
};

const deepScenarioLabel = (seed: string, i: number, scenario: DeepScenario): string =>
  `seed ${seed} scenario ${i} (memberships: ${scenario.memberships
    .map((m) => `${m.channelType}:${m.channelId}:${m.role}`)
    .join(', ')}; user: ${scenario.userId ?? 'anonymous'})`;

beforeAll(async () => {
  await seedDb.execute(sql`drop table if exists test_permission_parity_deep_rows`);
  await seedDb.execute(sql`
    create table test_permission_parity_deep_rows (
      id varchar primary key,
      organization_id varchar not null,
      course_id varchar,
      course_section_id varchar,
      project_id varchar,
      created_by varchar
    )
  `);
  await seedDb.insert(deepParityTable).values([...deepRows, foreignDeepRow]);
});

afterAll(async () => {
  await seedDb.execute(sql`drop table if exists test_permission_parity_deep_rows`);
});

// A consumer that pushes the predicate alone still stops at the organization, and a filter without scopes reads nothing.
describe('the bounds of a collection read', () => {
  const reader: Access<MembershipBaseModel> = { actorId: 'u1', isSystemAdmin: false, memberships: [], scopes: null };
  const idsFor = async (filter: CollectionReadFilter) => {
    const where = buildCollectionReadWhere(filter, deepParityTable, reader, rootId);
    return new Set((await seedDb.select({ id: deepParityTable.id }).from(deepParityTable).where(where)).map((r) => r.id));
  };

  it("reads no row without a scope, and only the organization's rows org-wide", async () => {
    expect(await idsFor({ orgWide: false, scopes: [] })).toEqual(new Set());
    expect(await idsFor({ orgWide: true, scopes: [] })).toEqual(new Set(deepRows.map((r) => r.id)));
  });
});

// Every role elevated: each grant reaches its channel's whole subtree, so intermediate grants cover deeper rows.
// `user` reads the same rows as membership rows: a person is visible through any row the engine and SQL agree on.
describe('deep-chain parity: intermediate ancestor grants agree between engine and SQL', () => {
  it.each([deepItem, 'user' as const])('agrees on every %s row across random policies, multi-level memberships and actors', async (entityType) => {
    const random = mulberry32(0xdeec);

    for (let i = 0; i < 250; i++) {
      const scenario = randomDeepScenario(random, entityType);
      const label = deepScenarioLabel('0xdeec', i, scenario);

      const fromEngine = deepEngineReadableIds(scenario, deepSubtreeHierarchy);
      const fromSql = await deepSqlReadableIds(scenario, deepSubtreeHierarchy);
      expect(fromSql, label).toEqual(fromEngine);
    }
  });

  // Sysadmin widens who can read, never what a placement-filtered list returns: the bypass keeps `requested` narrowing.
  it('an explicitly requested home-channel narrows a sysadmin read like any other', async () => {
    const sysadmin: Access<MembershipBaseModel> = { actorId: 'u1', isSystemAdmin: true, memberships: [], scopes: null };
    const sqlIdsFor = async (requested: { homeChannelId?: string; homeChannelIds?: string[] }) => {
      const rules = { policies: deepPolicies(() => 0), hierarchy: deepSubtreeHierarchy };
      const filter = resolveCollectionReadFilter(sysadmin, deepItem, rootId, requested, rules);
      const where = buildCollectionReadWhere(filter, deepParityTable, sysadmin, rootId);
      const rows = await seedDb.select({ id: deepParityTable.id }).from(deepParityTable).where(where);
      return new Set(rows.map((r) => r.id));
    };
    const homedAt = (...projectIds: string[]) =>
      new Set(deepRows.filter((r) => r.projectId !== null && projectIds.includes(r.projectId)).map((r) => r.id));

    expect(await sqlIdsFor({ homeChannelId: 'p1' })).toEqual(homedAt('p1'));
    expect(await sqlIdsFor({ homeChannelIds: ['p1', 'p2'] })).toEqual(homedAt('p1', 'p2'));
  });
});

// Non-elevated product roles see rows homed at their grant level; elevated roles keep subtree scope.
describe('elevated-role parity: home-scoped grants agree between engine and SQL', () => {
  it.each([deepItem, 'user' as const])(
    'agrees on every %s row across random policies and memberships with admins and staff elevated',
    async (entityType) => {
      const random = mulberry32(0x50b7);

      for (let i = 0; i < 100; i++) {
        const scenario = randomDeepScenario(random, entityType);
        const label = deepScenarioLabel('0x50b7', i, scenario);

        const fromEngine = deepEngineReadableIds(scenario, deepElevatedHierarchy);
        const fromSql = await deepSqlReadableIds(scenario, deepElevatedHierarchy);
        expect(fromSql, label).toEqual(fromEngine);
      }
    },
  );

  it('scopes a non-elevated course grant to course-HOMED rows only', async () => {
    const scenario: DeepScenario = {
      // Staff hold the cell too: the least role holds none another role lacks.
      policies: deepPolicies((channelType) => (channelType === 'course' ? 1 : 0)),
      memberships: [deepMembership('course', 'c1', 'student')],
      userId: 'u1',
    };
    // Rows homed at c1 itself, excluding section/project rows physically below it.
    const expected = new Set(deepRows.filter((r) => r.courseId === 'c1' && r.courseSectionId === null && r.projectId === null).map((r) => r.id));
    expect(deepEngineReadableIds(scenario, deepElevatedHierarchy)).toEqual(expected);
    expect(await deepSqlReadableIds(scenario, deepElevatedHierarchy)).toEqual(expected);
  });

  it('keeps subtree scope for a listed (staff) course grant', async () => {
    const scenario: DeepScenario = {
      policies: deepPolicies((channelType, role) => (channelType === 'course' && role === 'staff' ? 1 : 0)),
      memberships: [deepMembership('course', 'c1', 'staff')],
      userId: 'u1',
    };
    // Everything physically below c1: the course row plus its section and project rows.
    const expected = new Set(deepRows.filter((r) => r.courseId === 'c1').map((r) => r.id));
    expect(deepEngineReadableIds(scenario, deepElevatedHierarchy)).toEqual(expected);
    expect(await deepSqlReadableIds(scenario, deepElevatedHierarchy)).toEqual(expected);
  });

  it("matches a home-scoped 'own' grant only on the author's home-level rows", async () => {
    const scenario: DeepScenario = {
      policies: deepPolicies((channelType) => (channelType === 'course' ? 'own' : 0)),
      memberships: [deepMembership('course', 'c1', 'student')],
      userId: 'u1',
    };
    const expected = new Set(
      deepRows.filter((r) => r.courseId === 'c1' && r.courseSectionId === null && r.projectId === null && r.createdBy === 'u1').map((r) => r.id),
    );
    expect(deepEngineReadableIds(scenario, deepElevatedHierarchy)).toEqual(expected);
    expect(await deepSqlReadableIds(scenario, deepElevatedHierarchy)).toEqual(expected);
  });
});

// Real-config scenarios must agree across collection SQL, single-row checks, and SSE dispatch.
const realMembership = (channelType: ChannelEntityType, channelId: string, role: string, organizationId: string) =>
  actorMembership(channelType, channelId, role, organizationId);

const randomRealScenario = (random: () => number): { memberships: MembershipBaseModel[]; userId: string; isSystemAdmin: boolean } => {
  const memberships: MembershipBaseModel[] = [];
  if (random() < 0.5) memberships.push(realMembership(root, rootId, pick(random, hierarchy.getRoles(root)), rootId));
  // A grant in a DIFFERENT org must contribute nothing to this org's collection
  if (random() < 0.3) memberships.push(realMembership(root, 'org-other', pick(random, hierarchy.getRoles(root)), 'org-other'));
  if (homeType) {
    for (const subId of homeInstances) {
      if (random() < 0.4) memberships.push(realMembership(homeType, subId, pick(random, hierarchy.getRoles(homeType)), rootId));
    }
  }
  // SSE subscribers are always authenticated; 'outsider' stands in for a user with no rows
  return { memberships, userId: random() < 0.85 ? pick(random, users) : 'outsider', isSystemAdmin: random() < 0.15 };
};

/** Channel id columns as they appear on an activity event (and its row). */
// Intermediate nullable ancestors ride as null, exactly as a real row carries them;
// buildSubject's validateAncestorScope requires every ancestor key present on chains deeper than 2.
const rowChannelColumns = (row: ParityRow): Record<string, unknown> => ({
  [appConfig.entityIdColumnKeys[root]]: rootId,
  ...Object.fromEntries(
    chain
      .filter((channelType) => channelType !== root && channelType !== homeType)
      .map((channelType) => [appConfig.entityIdColumnKeys[channelType], null]),
  ),
  ...(homeIdKey ? { [homeIdKey]: row.homeChannelId } : {}),
});

/** The permission fields of a row, as a product event carries them. */
const dispatchRow = (row: ParityRow): PermissionRowData => ({
  id: row.id,
  createdBy: row.createdBy,
  ...liveRowColumns('attachment'),
  ...(drafts && { publishedAt: row.publishedAt }),
  ...rowChannelColumns(row),
  organizationId: rootId,
});

const dispatchEvent = (row: ParityRow): StreamProductEvent =>
  ({ entityType: 'attachment', ...rowChannelColumns(row) }) as unknown as StreamProductEvent;

describe('three-way mirror parity: SQL ≍ engine ≍ dispatch under the real app config', () => {
  it('agrees on every row for random membership sets and actors', async () => {
    const random = mulberry32(0x3a11);

    for (let i = 0; i < 100; i++) {
      const { memberships, userId, isSystemAdmin } = randomRealScenario(random);
      const label = `seed 0x3a11 scenario ${i} (memberships: ${memberships
        .map((m) => `${m.channelType}:${m.channelId}:${m.role}`)
        .join(', ')}; user: ${userId}; sysadmin: ${isSystemAdmin})`;

      const access: Access<MembershipBaseModel> = { actorId: userId, isSystemAdmin, memberships, scopes: null };

      const filter = resolveCollectionReadFilter(access, 'attachment', rootId);
      const where = engineRowsWhere(filter, access);
      const fromSql = new Set((await seedDb.select({ id: parityTable.id }).from(parityTable).where(where)).map((r) => r.id));

      for (const row of parityRows) {
        // Same subject shape dispatch builds: ancestor scope + the row itself
        const subject = rowSubject(row);
        const engineAllowed = checkAccess(access, 'read', subject).allowed;
        const dispatchAllowed = canReceiveProductEvent({ userId, isSystemAdmin, memberships }, dispatchEvent(row), dispatchRow(row));

        // A draft stays out of sync: the stream sends it to no one, its author included.
        expect(dispatchAllowed, `${label} → row ${row.id} dispatch-vs-engine`).toBe(engineAllowed && row.publishedAt !== null);
        expect(fromSql.has(row.id), `${label} → row ${row.id} sql-vs-engine`).toBe(engineAllowed);
      }
    }
  });

  // Drafts live outside the sync engine: dispatch drops them for the author and elevated readers alike.
  it('drops an unpublished draft at dispatch for everyone', async () => {
    const random = mulberry32(0xd2af);

    for (let i = 0; i < 50; i++) {
      const { memberships, userId, isSystemAdmin } = randomRealScenario(random);
      const subscriber = { userId, isSystemAdmin, memberships };
      const label = `seed 0xd2af scenario ${i} (memberships: ${memberships
        .map((m) => `${m.channelType}:${m.channelId}:${m.role}`)
        .join(', ')}; user: ${userId}; sysadmin: ${isSystemAdmin})`;

      for (const row of parityRows.filter((candidate) => candidate.publishedAt !== null)) {
        const event = dispatchEvent(row);
        const draft = { ...dispatchRow(row), publishedAt: null };
        const published = { ...draft, publishedAt: '2026-07-06T12:00:00Z' };

        const engineAllowed = checkAccess({ actorId: userId, isSystemAdmin, memberships, scopes: null }, 'read', rowSubject(row)).allowed;
        // A published row dispatches exactly like the engine decides; the same row as a draft never dispatches.
        expect(canReceiveProductEvent(subscriber, event, published), `${label} → row ${row.id} published`).toBe(engineAllowed);
        expect(canReceiveProductEvent(subscriber, event, draft), `${label} → row ${row.id} draft`).toBe(false);
      }
    }
  });
});
