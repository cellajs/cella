import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { AppError } from '#/core/error';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { type TenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { getIsoDate } from '#/utils/iso-date';

/** Why a tenant serves no one now, whoever asks. */
export type TenantStatusRefusal = 'suspended' | 'deleted' | 'expired';

/** Why a tenant refuses an actor now: its own status or end, or its sign-in policy, which names the connection to sign in through. */
export type TenantRefusal = { reason: TenantStatusRefusal } | { reason: 'sso_required'; connectionId: string };

/**
 * Why the tenant serves no one now, or null while it serves: a status other than active, or an end that passed. A demo
 * ends at its `expiresAt` with no write: the clock is read at the call.
 */
export const tenantRefusal = (tenant: Pick<TenantModel, 'status' | 'expiresAt'>): TenantStatusRefusal | null => {
  if (tenant.status !== 'active') return tenant.status;
  return tenant.expiresAt && tenant.expiresAt <= getIsoDate() ? 'expired' : null;
};

/** {@link tenantRefusal} for a tenant read by id: a row gone from under its bindings serves no one. */
export const statusRefusal = (tenant: TenantModel | undefined): TenantRefusal | null => {
  const reason = tenant ? tenantRefusal(tenant) : 'deleted';
  return reason && { reason };
};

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

/** The SSO entry page of a connection, where a person the sign-in policy refuses signs in again. */
export const ssoEntryPath = (connectionId: string) => `/auth/sso/${connectionId}`;

/**
 * The 403 for a refusal, for an actor who holds a foothold in the tenant: the status for a member to read, or the sign-in
 * policy's connection with its entry path.
 */
export const tenantRefusalError = (refusal: TenantRefusal): AppError =>
  refusal.reason === 'sso_required'
    ? new AppError(403, 'sso_required', 'warn', {
        meta: { resource: 'tenant', connectionId: refusal.connectionId, entryPath: ssoEntryPath(refusal.connectionId) },
      })
    : new AppError(403, 'forbidden', 'warn', { meta: { resource: 'tenant', tenantStatus: refusal.reason } });
