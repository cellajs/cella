// review:unreviewed

import { hierarchy } from 'shared';
import { nanoidTenant } from 'shared/utils/nanoid';
import type { TenantDbContext } from '#/core/context';
import { tenantWriteById } from '#/db/tenant-transaction';
import { dispatchMutation } from '#/lib/mutation-bus';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import type { InsertOrganizationModel } from '#/modules/organization/organization-db';
import { insertOrganization } from '#/modules/organization/organization-queries';
import type { InsertTenantModel } from '#/modules/tenants/tenants-db';
import { insertTenant } from '#/modules/tenants/tenants-queries';
import type { UserModel } from '#/modules/user/user-db';

interface CreateTenantOpts {
  tenant: Omit<InsertTenantModel, 'id' | 'createdBy'>;
  organization: Omit<InsertOrganizationModel, 'tenantId' | 'createdBy'>;
  /** Runs first in the transaction: serializes and caps the creation, then returns the creator. */
  resolveCreator: (txCtx: TenantDbContext) => Promise<UserModel>;
}

/**
 * Creates a tenant with its one organization and the creator as that organization's admin in one tenant transaction.
 * `organization.created` handlers run inside it: a throw, a handler's included, leaves no tenant behind.
 */
export async function createTenant({ tenant: tenantValues, organization: organizationValues, resolveCreator }: CreateTenantOpts) {
  const tenantId = nanoidTenant();

  return tenantWriteById(tenantId, async (tx) => {
    const txCtx = { var: { db: tx, tenantId } };
    const user = await resolveCreator(txCtx);
    const tenant = await insertTenant(txCtx, { values: { ...tenantValues, id: tenantId, createdBy: user.id } });
    const organization = await insertOrganization(txCtx, { ...organizationValues, tenantId, createdBy: user.id });
    const role = hierarchy.getMostPrivilegedRole('organization');
    const [membership] = await insertMemberships(txCtx, { items: [{ userId: user.id, createdBy: user.id, role, entity: organization }] });

    const memberCtx = await organizationMemberContext(txCtx, { user, tenant, organization });
    await dispatchMutation(memberCtx, 'organization.created', { after: [organization] });
    return { user, tenant, organization, membership };
  });
}
