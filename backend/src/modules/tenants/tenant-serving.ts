// review:unreviewed

import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { AppError } from '#/core/app-error';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { getIsoDate } from '#/utils/iso-date';

/** Why a tenant serves no actor now. */
export type TenantStatusRejection = 'suspended' | 'deleted' | 'expired';

/** Why the tenant serves no one now, or null while it serves; a tenant expires at `expiresAt` with no write. */
export const tenantRejection = (tenant: Pick<TenantModel, 'status' | 'expiresAt'>): TenantStatusRejection | null => {
  if (tenant.status !== 'active') return tenant.status;
  return tenant.expiresAt && tenant.expiresAt <= getIsoDate() ? 'expired' : null;
};

/** `tenantRejection` for a tenant read by id: a missing row serves no one. */
export const statusRejection = (tenant: TenantModel | undefined): TenantStatusRejection | null => (tenant ? tenantRejection(tenant) : 'deleted');

/** SQL condition matching tenants that are currently serving (`tenantRejection` returns null). */
export const tenantServesWhere = (): SQL =>
  sql`${tenantsTable.status} = 'active' AND (${tenantsTable.expiresAt} IS NULL OR ${tenantsTable.expiresAt} > ${getIsoDate()})`;

/** Admits a row whose tenant (the `organizationId` column) serves now, for a read across tenants. */
export const servingTenantWhere = (organizationId: AnyPgColumn): SQL =>
  sql`EXISTS (SELECT 1 FROM ${tenantsTable} WHERE ${tenantsTable.id} = ${organizationId} AND ${tenantServesWhere()})`;

/** A connection takes sign-ins, launches and imports while it is active and its tenant serves. */
export const connectionServes = async (connection: { status: string; organizationId: string }): Promise<boolean> => {
  if (connection.status !== 'active') return false;
  return !statusRejection(await loadTenant(connection.organizationId));
};

/** A tenant's 403 for an actor: `sso_required` when the policy requires SSO, else `forbidden` with no reason. */
export const tenantRejectionError = ({ connectionId }: { connectionId?: string } = {}): AppError =>
  connectionId
    ? new AppError(403, 'sso_required', 'warn', { meta: { resource: 'tenant', connectionId, entryPath: `/auth/sso/${connectionId}` } })
    : new AppError(403, 'forbidden', 'warn', { meta: { resource: 'tenant' } });
