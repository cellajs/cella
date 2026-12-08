import { and, eq, getColumns, sql } from 'drizzle-orm';
import { pgTable, varchar } from 'drizzle-orm/pg-core';
import {
  type Access,
  hierarchy as appHierarchy,
  type ChannelEntityType,
  type EntityHierarchy,
  entityIdColumnKey,
  entityIdColumnName,
  type PolicyMatrix,
  policyMatrix,
  type SubjectForPermission,
} from 'shared';
import { coursesMatrixFixture, projectsMatrixFixture } from 'shared/testing/app-matrices';
import { getAllDecisions } from 'shared/testing/policies';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getSeedDb } from '#/db/db';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import { draftChannelVisibleTo } from './channel-collection-scope';
import { channelCandidatesWhere } from './list-readable-channels';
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

/** Scratch channel table: one row set per config and channel type, with an id column per channel level above one. */
const table = pgTable('test_channel_list_rows', {
  id: varchar('id').primaryKey(),
  setKey: varchar('set_key').notNull(),
  publishedAt: varchar('published_at'),
  ...Object.fromEntries(levels.map((level) => [entityIdColumnKey(level), varchar(entityIdColumnName(level))])),
});

interface ChannelRow {
  id: string;
  publishedAt: string | null;
  createdBy: string;
  /** Ancestor id per level above the row's type. */
  chain: Record<string, string>;
}

/**
 * Every placement of a channel of the type: below the organization each ancestor on its first or second id, in two
 * organizations, published and draft, written by the actor and by another.
 */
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
    sql`create table test_channel_list_rows (id varchar primary key, set_key varchar not null, published_at varchar${sql.join(levelColumns)})`,
  );
  await seedDb
    .insert(table)
    .values(sets.flatMap(({ setKey, rows }) => rows.map((row) => ({ id: row.id, setKey, publishedAt: row.publishedAt, ...columnsOf(row) }))));
});

afterAll(async () => {
  await seedDb.execute(sql`drop table if exists test_channel_list_rows`);
});

// A list keeps the candidates the single read (engine and draft rule) admits: it equals that read when no admitted row
// falls outside them, for each role at the type or above it, a system admin and a caller without a membership.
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
    const access: Access<MembershipBaseModel> = { actorId: 'actor', isSystemAdmin, memberships, scopes: null };
    const reads = (row: ChannelRow) => {
      const columns = { id: row.id, publishedAt: row.publishedAt, ...columnsOf(row) };
      // The fixtures' channel types are not the app's: the subject is cast, and no binding applies to a channel.
      const subject = {
        entityType: channelType,
        id: row.id,
        createdBy: row.createdBy,
        channelIds: row.chain,
        row: columns,
      } as unknown as SubjectForPermission;
      const options = { actorId: 'actor', isSystemAdmin, visitorViews: {}, hierarchy, productBindings: [] };
      return (
        getAllDecisions(policies, memberships, subject, options).can.read &&
        draftChannelVisibleTo(channelType as ChannelEntityType, columns, access, { policies, hierarchy })
      );
    };

    const candidates = await seedDb
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.setKey, setKey), channelCandidatesWhere(access, channelType, getColumns(table), hierarchy)));
    const candidateIds = new Set(candidates.map(({ id }) => id));

    const single = rows.filter(reads).map(({ id }) => id);
    expect(rows.filter((row) => candidateIds.has(row.id) && reads(row)).map(({ id }) => id)).toEqual(single);
  });
});
