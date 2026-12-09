import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { pgTable, varchar } from 'drizzle-orm/pg-core';
import {
  hierarchy as appHierarchy,
  type ChannelEntityType,
  type EntityHierarchy,
  entityIdColumnKey,
  entityIdColumnName,
  type PolicyMatrix,
  policyMatrix,
  type RowToCheck,
} from 'shared';
import { coursesMatrixFixture, projectsMatrixFixture } from 'shared/testing/app-matrices';
import { channelReadGrantsOf, getAllDecisions } from 'shared/testing/policies';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '#/core/error';
import { baseDb, getSeedDb } from '#/db/db';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { type OrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import { adminDb, createTestOrganization } from '../../tests/helpers';
import { clearSecurityTestData } from '../../tests/security/helpers';
import { getValidChannel } from './get-valid-channel';
import { channelGrantsWhere } from './read-grants';
import { readableChannelsWhere } from './readable-rows';
import { actorMembership } from './tests/actor-membership';

const seedDb = getSeedDb();

/** The app's own hierarchy and matrix, and two copied from apps built on the template. */
const configs: { name: string; hierarchy: EntityHierarchy; policies: PolicyMatrix }[] = [
  { name: 'app', hierarchy: appHierarchy, policies: policyMatrix },
  ...[projectsMatrixFixture, coursesMatrixFixture].map(({ name, hierarchy, permissions }) => ({
    name,
    hierarchy,
    policies: permissions.policyMatrix,
  })),
];

const levels = [...new Set(configs.flatMap(({ hierarchy }) => hierarchy.channelTypes.flatMap((type) => hierarchy.getOrderedAncestors(type))))];

/** Scratch channel table: one row set per config and channel type, and an id column per ancestor level. */
const table = pgTable('test_channel_list_rows', {
  id: varchar('id').primaryKey(),
  setKey: varchar('set_key').notNull(),
  publishedAt: varchar('published_at'),
  createdBy: varchar('created_by'),
  ...Object.fromEntries(levels.map((level) => [entityIdColumnKey(level), varchar(entityIdColumnName(level))])),
});

interface ChannelRow {
  id: string;
  publishedAt: string | null;
  createdBy: string;
  /** Ancestor id per level above the row's type. */
  chain: Record<string, string>;
}

/** Each ancestor chain of a `channelType` row in two organizations, published and draft, written by `actor` and `other`. */
const rowsOf = (setKey: string, hierarchy: EntityHierarchy, channelType: string): ChannelRow[] => {
  const below = hierarchy.getOrderedAncestors(channelType).filter((level) => level !== 'organization');
  const chains: Record<string, string>[] =
    channelType === 'organization'
      ? [{}, {}]
      : ['org-1', 'org-2'].flatMap((organizationId) =>
          Array.from({ length: 1 << below.length }, (_, mask) => ({
            organization: organizationId,
            ...Object.fromEntries(below.map((level, i) => [level, `${organizationId}:${level}-${((mask >> i) & 1) + 1}`])),
          })),
        );
  return chains.flatMap((chain, i) =>
    ['2026-08-01T00:00:00Z', null].flatMap((publishedAt, j) =>
      ['actor', 'other'].map((createdBy) => ({ id: `${setKey}:${i}.${j}.${createdBy}`, publishedAt, createdBy, chain })),
    ),
  );
};

const columnsOf = (row: ChannelRow) => Object.fromEntries(Object.entries(row.chain).map(([level, id]) => [entityIdColumnKey(level), id]));

const sets = configs.flatMap(({ name, hierarchy, policies }) =>
  hierarchy.channelTypes.map((channelType) => {
    const setKey = `${name}:${channelType}`;
    return { setKey, hierarchy, policies, channelType, rows: rowsOf(setKey, hierarchy, channelType) };
  }),
);

beforeAll(async () => {
  await seedDb.execute(sql`drop table if exists test_channel_list_rows`);
  const levelColumns = levels.map((level) => sql`, ${sql.identifier(entityIdColumnName(level))} varchar`);
  await seedDb.execute(
    sql`create table test_channel_list_rows (id varchar primary key, set_key varchar not null, published_at varchar, created_by varchar${sql.join(levelColumns)})`,
  );
  await seedDb
    .insert(table)
    .values(
      sets.flatMap(({ setKey, rows }) =>
        rows.map((row) => ({ id: row.id, setKey, publishedAt: row.publishedAt, createdBy: row.createdBy, ...columnsOf(row) })),
      ),
    );
});

afterAll(async () => {
  await seedDb.execute(sql`drop table if exists test_channel_list_rows`);
});

// The list's SQL holds exactly the rows the engine's single read admits, its draft rule included.
describe.each(sets)('$setKey list ≍ single read', ({ setKey, hierarchy, policies, channelType, rows }) => {
  const membershipIdsAt = (level: string) => {
    if (level === channelType) return rows.slice(0, 4).map(({ id }) => id);
    return [level === 'organization' ? 'org-1' : `org-1:${level}-1`];
  };
  const cases = [
    ...[channelType, ...hierarchy.getOrderedAncestors(channelType)].flatMap((level) =>
      hierarchy.getRoles(level).map((role) => ({
        label: `${level} ${role}`,
        isSystemAdmin: false,
        memberships: membershipIdsAt(level).map((id) => actorMembership(level, id, role, channelType === 'organization' ? id : 'org-1')),
      })),
    ),
    { label: 'system admin', isSystemAdmin: true, memberships: [] as MembershipBaseModel[] },
    { label: 'no membership', isSystemAdmin: false, memberships: [] as MembershipBaseModel[] },
  ];

  it.each(cases)('$label', async ({ isSystemAdmin, memberships }) => {
    const grants = channelReadGrantsOf(policies, { bindings: memberships, isSystemAdmin }, channelType as ChannelEntityType, { hierarchy });
    const reads = (row: ChannelRow) => {
      const columns = { id: row.id, publishedAt: row.publishedAt, ...columnsOf(row) };
      // The fixtures' channel types are not the app's, and no product binding applies to a channel.
      const toCheck = {
        entityType: channelType,
        id: row.id,
        createdBy: row.createdBy,
        channelIds: row.chain,
        fields: columns,
      } as unknown as RowToCheck;
      const options = { actorId: 'actor', isSystemAdmin, visitorViews: {}, hierarchy, productBindings: [] };
      return getAllDecisions(policies, memberships, toCheck, options).can.read;
    };

    const listed = await seedDb
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.setKey, setKey), channelGrantsWhere(grants, table, channelType, 'actor')));

    expect(listed.map(({ id }) => id).sort()).toEqual(
      rows
        .filter(reads)
        .map(({ id }) => id)
        .sort(),
    );
  });
});

/** The organizations the list test creates, each in a tenant of its own, in name order. */
const organizationKeys = ['live', 'draft', 'archived', 'foreign', 'second'] as const;
type OrganizationKey = (typeof organizationKeys)[number];

const memberOf: OrganizationKey[] = ['live', 'draft', 'archived', 'second'];

interface ListCase {
  label: string;
  isSystemAdmin: boolean;
  role: string | null;
  /** The scope mask of an API key or access token; unset for a session. */
  scopes?: [];
  /** Lists inside this organization's tenant, like a route behind `tenantGuard`. */
  tenantOf?: OrganizationKey;
  includeArchived?: boolean;
  /** Narrows the list to these organizations. */
  keep?: OrganizationKey[];
}

const accesses = [
  ...appHierarchy.getRoles('organization').map((role) => ({ label: role, isSystemAdmin: false, role })),
  { label: 'non-member', isSystemAdmin: false, role: null },
  { label: 'system admin', isSystemAdmin: true, role: null },
  { label: 'key without organization:read', isSystemAdmin: false, role: appHierarchy.getMostPrivilegedRole('organization'), scopes: [] as [] },
];
const variants: Omit<ListCase, 'label' | 'isSystemAdmin' | 'role'>[] = [
  {},
  { tenantOf: 'live' },
  { includeArchived: true },
  { keep: ['draft', 'foreign', 'second'] },
];
const listCases: ListCase[] = accesses.flatMap((access) =>
  variants.map((variant) => ({ ...access, ...variant, label: `${access.label} ${JSON.stringify(variant)}` })),
);

// On the organizations table: a list holds the rows a single read admits, after tenant, archive and narrowing filters.
describe('organization list ≍ single read', () => {
  const organizations = {} as Record<OrganizationKey, OrganizationModel>;

  beforeAll(async () => {
    await clearSecurityTestData();
    for (const [index, key] of organizationKeys.entries()) {
      organizations[key] = await createTestOrganization({
        name: `list-${index}-${key}`,
        ...(key === 'draft' && { publishedAt: null }),
        ...(key === 'archived' && { archived: true }),
      });
    }
  });

  afterAll(async () => {
    await clearSecurityTestData();
  });

  /** Whether `getValidChannel` admits the read, in the row's own tenant as `tenantGuard` sets it. */
  const readsAlone = (vars: Parameters<typeof getValidChannel>[0]['var'], id: string) =>
    getValidChannel({ var: vars }, id, 'organization', 'read').then(
      () => true,
      (error) => {
        if (error instanceof AppError && error.status === 404) return false;
        throw error;
      },
    );

  it.each(listCases)('$label', async ({ isSystemAdmin, role, scopes = null, tenantOf, includeArchived = false, keep }) => {
    const memberships = role ? memberOf.map((key) => actorMembership('organization', organizations[key].id, role, organizations[key].id)) : [];
    const vars = { db: baseDb, actor: { id: 'actor', bindings: memberships, scopes }, isSystemAdmin };
    const tenantId = tenantOf && organizations[tenantOf].tenantId;
    const keptIds = keep?.map((key) => organizations[key].id);

    const listed = await adminDb
      .select({ id: organizationsTable.id })
      .from(organizationsTable)
      .where(
        and(
          readableChannelsWhere({ var: { ...vars, tenantId } }, organizationsTable),
          includeArchived ? undefined : eq(organizationsTable.archived, false),
          keptIds && inArray(organizationsTable.id, keptIds),
        ),
      )
      .orderBy(asc(organizationsTable.name), asc(organizationsTable.id));

    const rows = await adminDb
      .select({ id: organizationsTable.id, tenantId: organizationsTable.tenantId, archived: organizationsTable.archived })
      .from(organizationsTable)
      .orderBy(asc(organizationsTable.name), asc(organizationsTable.id));
    const read: string[] = [];
    for (const row of rows) {
      if ((tenantId && row.tenantId !== tenantId) || (row.archived && !includeArchived) || (keptIds && !keptIds.includes(row.id))) continue;
      if (await readsAlone({ ...vars, tenantId: row.tenantId }, row.id)) read.push(row.id);
    }

    expect(listed.map(({ id }) => id)).toEqual(read);
  });
});
