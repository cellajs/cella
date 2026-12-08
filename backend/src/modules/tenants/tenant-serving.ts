import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { AppError } from '#/core/error';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { getIsoDate } from '#/utils/iso-date';

/** Why a tenant serves no one now, whoever asks. */
export type TenantStatusRefusal = 'suspended' | 'deleted' | 'expired';

/**
 * Why the tenant serves no one now, or null while it serves: a status other than active, or an end that passed. A demo
 * ends at its `expiresAt` with no write: the clock is read at the call.
 */
export const tenantRefusal = (tenant: Pick<TenantModel, 'status' | 'expiresAt'>): TenantStatusRefusal | null => {
  if (tenant.status !== 'active') return tenant.status;
  return tenant.expiresAt && tenant.expiresAt <= getIsoDate() ? 'expired' : null;
};

/** {@link tenantRefusal} for a tenant read by id: a row gone from under its bindings serves no one. */
export const statusRefusal = (tenant: TenantModel | undefined): TenantStatusRefusal | null => (tenant ? tenantRefusal(tenant) : 'deleted');

/** The condition on a `tenants` row that {@link tenantRefusal} answers null for, at the statement's clock. */
export const servingTenantRow = (): SQL =>
  sql`${tenantsTable.status} = 'active' AND (${tenantsTable.expiresAt} IS NULL OR ${tenantsTable.expiresAt} > ${getIsoDate()})`;

/** Admits a row whose tenant, which `tenantId` names, serves now ({@link tenantRefusal}): for a reader of rows of many tenants. */
export const servingTenantWhere = (tenantId: AnyPgColumn): SQL =>
  sql`EXISTS (SELECT 1 FROM ${tenantsTable} WHERE ${tenantsTable.id} = ${tenantId} AND ${servingTenantRow()})`;

/** A connection takes sign-ins, launches and imports while it is active and its tenant serves ({@link tenantRefusal}). */
export const connectionServes = async (connection: { status: string; tenantId: string }): Promise<boolean> => {
  if (connection.status !== 'active') return false;
  return !statusRefusal(await loadTenant(connection.tenantId));
};

/**
 * The 403 of a tenant that refuses an actor: `sso_required` with the connection and its SSO entry page when the sign-in
 * policy sends the person there, else the "not yours" that names no reason.
 */
export const tenantRefusalError = ({ connectionId }: { connectionId?: string } = {}): AppError =>
  connectionId
    ? new AppError(403, 'sso_required', 'warn', { meta: { resource: 'tenant', connectionId, entryPath: `/auth/sso/${connectionId}` } })
    : new AppError(403, 'forbidden', 'warn', { meta: { resource: 'tenant' } });
