import { eq } from 'drizzle-orm';
import { hierarchy } from 'shared';
import { getSeedDb } from '#/db/db';
import { mockMany, setMockContext } from '#/mocks';
import { type InsertMembershipModel, membershipsTable } from '#/modules/memberships/memberships-db';
import { getMembershipOrderOffset, mockChannelMembership } from '#/modules/memberships/memberships-mocks';
import { type OrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { type UserModel, usersTable } from '#/modules/user/user-db';
import { mockEmail, mockUser } from '#/modules/user/user-mocks';
import { insertUsers } from '#/modules/user/user-queries';
import { startSpinner, succeedSpinner, warnSpinner } from '#/utils/console';
import { defaultAdminUser } from '../fixtures';
import type { SeedScript } from '../types';
import { textDocument } from './description-document';
import { membersPerOrganization, tenantCount } from './organization.app';
import { toBatches } from './seed-volume';

// UUIDs get a '00000000-' prefix and nanoids a 'gen-' prefix
setMockContext('script');

// Seed scripts use admin connection for privileged operations
const db = getSeedDb();

const ORGANIZATIONS_PER_TENANT = 1;
const SYSTEM_ADMIN_MEMBERSHIP_COUNT = 10;

const isOrganizationSeeded = async () => {
  const organizationsInTable = await db.select().from(organizationsTable).limit(1);

  return organizationsInTable.length > 0;
};

// Seed organizations with data
export const organizationsSeed = async () => {
  const spinner = startSpinner('Seeding organizations...');

  if (await isOrganizationSeeded()) {
    warnSpinner('Organizations table not empty → skip seeding');
    return;
  }

  // One organization per tenant: a constraint allows no more
  const tenantRecords = Array.from({ length: tenantCount }, (_, i) => ({
    name: `Tenant ${i + 1}`,
    createdBy: defaultAdminUser.id,
  }));
  const tenants = await db.insert(tenantsTable).values(tenantRecords).returning().onConflictDoNothing();

  // Set createdBy to admin so system admin can access all orgs via RLS (createdBy match)
  const organizationRecords = mockMany(mockOrganization, tenantCount * ORGANIZATIONS_PER_TENANT).map((org, i) => ({
    ...org,
    tenantId: tenants[Math.floor(i / ORGANIZATIONS_PER_TENANT)].id,
    createdBy: defaultAdminUser.id,
    // The details editor reads only a block document: the mock's plain text opens as an empty editor
    welcomeText: textDocument(`Welcome to ${org.name}!`),
  }));
  const organizations = await db.insert(organizationsTable).values(organizationRecords).returning().onConflictDoNothing();

  spinner.text = 'Seeding members and memberships...';

  const [adminUser] = await db.select().from(usersTable).where(eq(usersTable.id, defaultAdminUser.id)).limit(1);

  const adminMemberships: InsertMembershipModel[] = [];

  for (const organization of organizations) {
    // Batched: thousands of ~20-column rows overrun the Postgres bind-parameter limit in one statement
    const userRecords = mockMany(() => mockUser(), membersPerOrganization);
    const users: UserModel[] = [];
    for (const batch of toBatches(userRecords)) {
      users.push(...(await insertUsers({ var: { db } }, { users: batch, onConflictDoNothing: true })));
    }

    const emailRecords = users.map(mockEmail);
    for (const batch of toBatches(emailRecords)) {
      await db.insert(emailsTable).values(batch).onConflictDoNothing();
    }

    const membershipRecords = users.map((user) => mockChannelMembership('organization', organization, user));

    for (const batch of toBatches(membershipRecords)) {
      await db.insert(membershipsTable).values(batch).onConflictDoNothing();
    }

    addAdminMembership(adminUser, organization, adminMemberships);
  }

  if (adminMemberships.length) {
    await db.insert(membershipsTable).values(adminMemberships).onConflictDoNothing();
  }

  // One organization the seed admin administers starts as a draft: publishing can be tried by hand
  const draftOrganizationId = adminMemberships[0]?.channelId;
  if (draftOrganizationId && hierarchy.canDraft('organization')) {
    await db.update(organizationsTable).set({ publishedAt: null }).where(eq(organizationsTable.id, draftOrganizationId));
  }

  succeedSpinner(
    `Created ${tenantCount} tenants, one organization each (${tenantCount * ORGANIZATIONS_PER_TENANT} total), ${membersPerOrganization} members per org`,
  );
};

const addAdminMembership = (adminUser: UserModel, organization: OrganizationModel, adminMemberships: InsertMembershipModel[]) => {
  if (getMembershipOrderOffset(organization.id) % 2 !== 0) return;

  if (adminMemberships.length >= SYSTEM_ADMIN_MEMBERSHIP_COUNT) return;

  const membership = mockChannelMembership('organization', organization, adminUser);

  // Admin and not hidden: each of these organizations shows in the seed admin's menu and home feed
  membership.role = 'admin';
  membership.displayOrder = 1 + adminMemberships.length * 10;

  adminMemberships.push(membership);
};

export const seedConfig: SeedScript = { name: 'organizations', run: organizationsSeed };
