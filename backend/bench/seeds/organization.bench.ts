// review:reviewed by:flipvanhaaren (2026-12-13, d9f7a333)

import type { BenchPool, BenchSeed } from '@cellajs/cli/bench';
import { checkAccess, hierarchy, type RowToCheck } from 'shared';
import { existingRowColumns } from 'shared/testing/existing-row-columns';
import { createPgConnection } from '#/db/create-pg-connection';
import type { InsertSessionModel } from '#/modules/auth/core/sessions/sessions-db';
import type { InsertMembershipModel } from '#/modules/memberships/memberships-db';
import { mockChannelMembership } from '#/modules/memberships/memberships-mocks';
import type { InsertOrganizationModel } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import type { Restrictions } from '#/modules/tenants/tenants-schema';
import type { InsertUserModel } from '#/modules/user/user-db';
import { mockEmail, mockUser } from '#/modules/user/user-mocks';
import { insertUsers } from '#/modules/user/user-queries';
import { hashToken } from '#/utils/hash-token';
import type { MergePatch } from '#/utils/merge-patch';
import { dbUrl } from '../config';
import { benchHome } from './attachment.bench';
import { attachmentId, benchIdsWhere, benchOrgId, emailId, sessionId, sessionSecret, totalAttachments, totalUsers, userEmail, userId } from './ids';

/** The CLI exports the type of the pool only. */
type BenchPoolClient = Awaited<ReturnType<BenchPool['connect']>>;

/** A bench organization; its tenant takes its id. */
interface BenchOrganization {
  id: string;
  name: string;
  slug: string;
}

/** The organization every scenario but `full-list-read` works in: every bench user is a member. */
const benchOrganization: BenchOrganization = { id: benchOrgId, name: 'Load Test Organization', slug: 'xbench-org' };

/** Lifts the attachment cap, which the seeded attachments exceed, and raises the points budget to the ceiling `pointsLimiter` holds for each user. */
export async function upsertBenchTenant(pool: BenchPool, id: string, now: string): Promise<void> {
  const patch = { quotas: { attachment: 'unlimited' }, rateLimits: { apiPointsPerHour: 'unlimited' } } satisfies MergePatch<Restrictions>;
  const restrictions = JSON.stringify(patch);
  await pool.query(
    'INSERT INTO tenants (id, restrictions, created_at) VALUES ($1, $2::jsonb, $3) ON CONFLICT (id) DO UPDATE SET restrictions = $2::jsonb',
    [id, restrictions, now],
  );
}

/**
 * Tables whose rows in a bench tenant carry no bench id.
 * The Yjs relay seeds a document from its entity row only once the last run's document is gone.
 */
const tenantTables = ['activities', 'memberships', 'yjs_updates', 'yjs_documents'];

/** Deletes a bench tenant and its rows in `tenantTables`. A row with a bench id goes in the cleanup of the seed that wrote it. */
export async function deleteBenchTenant(client: BenchPoolClient, organizationId: string): Promise<void> {
  for (const table of tenantTables) await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]);
  await client.query('DELETE FROM tenants WHERE id = $1', [organizationId]);
}

const loadtestUser = (index: number): InsertUserModel => ({
  ...mockUser({ email: userEmail(index) }),
  id: userId(index),
  name: `Load Test User ${index}`,
  givenName: 'Load',
  familyName: `User ${index}`,
  slug: `xbench-user-${index}`,
  newsletter: false,
});

const loadtestEmail = (index: number) => ({ ...mockEmail({ id: userId(index), email: userEmail(index) }), id: emailId(index) });

/** The row of a bench organization. A time zone drawn at each seeding would move its day, and every user would stamp an active day again. */
export const loadtestOrganization = ({ id, name, slug }: BenchOrganization): InsertOrganizationModel => ({
  ...mockOrganization({ id, name }),
  slug,
  timeZone: 'UTC',
});

/** Users from this index up to the attachment count each own the attachment they edit; the scenarios' fixed writers come before it. */
const firstAuthor = 100;

const adminRole = hierarchy.getMostPrivilegedRole('organization');

/** A bench attachment as the permission engine reads it; `null` marks an ancestor its home leaves unused. */
const benchRow = (index: number): RowToCheck => ({
  entityType: 'attachment',
  id: attachmentId(index),
  createdBy: userId(index),
  channelIds: Object.fromEntries(hierarchy.getOrderedAncestors('attachment').map((type) => [type, benchHome.channelIdsByType[type] ?? null])),
  fields: existingRowColumns('attachment'),
});

/**
 * The least privileged organization role that reads another user's bench attachment and writes its own.
 * In an app where only the first role does, every bench user is an admin.
 */
const authorRole =
  hierarchy
    .getRoles('organization')
    .toReversed()
    .find((role) => {
      const access = {
        actorId: userId(firstAuthor),
        scopes: null,
        bindings: [{ channelType: 'organization' as const, channelId: benchOrgId, role }],
      };
      const own = benchRow(firstAuthor);
      return (
        checkAccess(access, 'read', benchRow(0)).allowed &&
        (['create', 'update', 'delete'] as const).every((action) => checkAccess(access, action, own).allowed)
      );
    }) ?? adminRole;

/** The membership of bench user `userIndex` in a bench organization: authors are a second reader class beside the admins. */
export const loadtestOrgMembership = (userIndex: number, organization = benchOrganization): InsertMembershipModel => ({
  ...mockChannelMembership('organization', organization, { id: userId(userIndex) }),
  role: userIndex >= firstAuthor && userIndex < totalAttachments ? authorRole : adminRole,
  createdBy: userId(0),
  displayOrder: userIndex + 1,
});

/** A scenario seals the cookie of user `index` from `sessionSecret(index)`, without a query. */
const loadtestSession = (index: number, expiresAt: string): InsertSessionModel => ({
  id: sessionId(index),
  secretHash: hashToken(sessionSecret(index)),
  kind: 'regular',
  userId: userId(index),
  deviceType: 'desktop',
  deviceName: null,
  deviceOs: null,
  browser: null,
  authMethod: 'magic',
  expiresAt,
});

export default [
  {
    kind: 'custom',
    name: 'tenant',
    order: 10,
    cleanup: ({ client }) => deleteBenchTenant(client, benchOrgId),
    seed: ({ pool, now }) => upsertBenchTenant(pool, benchOrgId, now),
  },
  {
    kind: 'custom',
    name: 'users',
    order: 20,
    cleanup: async ({ client }) => {
      await client.query(`DELETE FROM users WHERE ${benchIdsWhere}`);
      await client.query(`DELETE FROM actors WHERE ${benchIdsWhere}`);
    },
    seed: async ({ now }) => {
      const users = Array.from({ length: totalUsers }, (_, i) => ({ ...loadtestUser(i), createdAt: now }));
      // The user insert writes the actor rows too and takes a Drizzle connection.
      const db = createPgConnection(dbUrl, { max: 1 });
      try {
        await insertUsers({ var: { db } }, { users });
      } finally {
        await db.$client.end();
      }
    },
  },
  {
    table: 'emails',
    order: 30,
    cleanupWhere: benchIdsWhere,
    rows: ({ now }) => Array.from({ length: totalUsers }, (_, i) => ({ ...loadtestEmail(i), provenAt: now, createdAt: now })),
  },
  {
    table: 'organizations',
    order: 40,
    cleanupWhere: benchIdsWhere,
    rows: ({ now }) => [{ ...loadtestOrganization(benchOrganization), createdAt: now }],
  },
  {
    table: 'memberships',
    order: 50,
    cleanupWhere: `organization_id = '${benchOrgId}'`,
    rows: ({ now }) => Array.from({ length: totalUsers }, (_, i) => ({ ...loadtestOrgMembership(i), createdAt: now })),
  },
  {
    table: 'sessions',
    order: 60,
    cleanupWhere: benchIdsWhere,
    rows: () => {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      return Array.from({ length: totalUsers }, (_, i) => loadtestSession(i, expiresAt));
    },
  },
] satisfies BenchSeed[];
