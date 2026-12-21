// review:unreviewed

import { and, eq, inArray } from 'drizzle-orm';
import type { EntityRole } from 'shared';
import type { DbContext } from '#/core/context';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { type SystemRoleModel, systemRolesTable } from '#/modules/system/system-roles-db';
import { servingTenantWhere } from '#/modules/tenants/tenant-serving';
import { emailsTable } from '#/modules/user/emails-db';
import { hasProvenEmail } from '#/modules/user/helpers/select';
import { usersTable } from '#/modules/user/user-db';

/** The addresses among `emails` an account has proven. */
export const findProvenEmails = async (ctx: DbContext, { emails }: { emails: string[] }) =>
  ctx.var.db.select({ email: emailsTable.email }).from(emailsTable).where(inArray(emailsTable.email, emails));

/**
 * Members of these organizations with one of `roles` who take the newsletter, one row per user.
 * An account without a proven address and a member of a tenant that does not serve get no mail, as with the digest.
 */
export const findNewsletterRecipients = async (ctx: DbContext, { organizationIds, roles }: { organizationIds: string[]; roles: EntityRole[] }) =>
  ctx.var.db
    .selectDistinct({ userId: usersTable.id, email: usersTable.email, name: usersTable.name })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .where(
      and(
        eq(membershipsTable.channelType, 'organization'),
        inArray(membershipsTable.organizationId, organizationIds),
        inArray(membershipsTable.role, roles),
        eq(usersTable.newsletter, true),
        hasProvenEmail(usersTable.id),
        servingTenantWhere(membershipsTable.tenantId),
      ),
    );

/** The user's system role row when they hold `role`; undefined otherwise. */
export const findSystemRole = async (ctx: DbContext, { userId, role }: { userId: string; role: SystemRoleModel['role'] }) => {
  const rows = await ctx.var.db
    .select({ role: systemRolesTable.role })
    .from(systemRolesTable)
    .where(and(eq(systemRolesTable.userId, userId), eq(systemRolesTable.role, role)))
    .limit(1);
  return rows.at(0);
};

/** Which of these users hold `role`. */
export const findSystemRoleHolders = async (ctx: DbContext, { userIds, role }: { userIds: string[]; role: SystemRoleModel['role'] }) =>
  ctx.var.db
    .select({ userId: systemRolesTable.userId })
    .from(systemRolesTable)
    .where(and(inArray(systemRolesTable.userId, userIds), eq(systemRolesTable.role, role)));
