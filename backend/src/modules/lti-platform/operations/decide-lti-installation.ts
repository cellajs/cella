// review:unreviewed

import type { AccessScope } from 'shared';
import { AppError } from '#/core/app-error';
import type { DbContext, OrgContext, UserContext } from '#/core/context';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { requestedFields } from '#/modules/lti-platform/helpers/platform-offer';
import type { LtiReleasableField } from '#/modules/lti-platform/lti-installations-db';
import {
  approveLtiInstallation,
  deleteOrganizationLtiRegistration,
  type LtiInstallationRecord,
  lockLtiInstallation,
  updateLtiInstallation,
} from '#/modules/lti-platform/lti-platform-queries';
import type { UpdateLtiInstallationInput } from '#/modules/lti-platform/lti-platform-schema';
import { toLtiInstallation } from '#/modules/lti-platform/operations/list-lti-installations';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { countActiveServiceAccounts } from '#/modules/service-accounts/service-accounts-queries';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import { log } from '#/utils/logger';

/** Locks a pending LTI installation; throws 404 if missing or 409 if already decided. */
const lockPendingInstallation = async (txCtx: DbContext, { id, organizationId }: { id: string; organizationId: string }) => {
  const found = await lockLtiInstallation(txCtx, { id, organizationId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  if (found.account.status !== 'pending') throw new AppError(409, 'lti_installation_not_pending', 'warn', { meta: { installationId: id } });
  return found;
};

/** Rejects any scope not requested by the LTI tool or unsupported by the platform with 400 `lti_scope_not_grantable`. */
const requireScopesGrantable = ({ client }: Pick<LtiInstallationRecord, 'client'>, grantedScopes: AccessScope[]) => {
  const rejected = grantedScopes.find((scope) => !client.requestedScopes?.includes(scope) || scope !== ltiNrps.accessScope);
  if (rejected) throw new AppError(400, 'lti_scope_not_grantable', 'warn', { meta: { scope: rejected } });
};

/** Rejects any personal field not requested by the LTI tool's claims with 400 `lti_field_not_requested`. */
const requireFieldsRequested = ({ client }: Pick<LtiInstallationRecord, 'client'>, releasedFields: LtiReleasableField[]) => {
  const requested = requestedFields(client.ltiToolConfig.claims);
  const unrequested = releasedFields.find((field) => !requested.includes(field));
  if (unrequested) throw new AppError(400, 'lti_field_not_requested', 'warn', { meta: { field: unrequested } });
};

/**
 * Approves a pending LTI installation with empty initial grants, checking tenant service-account quota.
 * @throws AppError 403 (quota exceeded), 404 (not found), or 409 (not pending).
 */
export async function approveLtiInstallationOp(ctx: UserContext & OrgContext, id: string) {
  const { organizationId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const approved = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockPendingInstallation(txCtx, { id, organizationId });
    // Locked before the count: approvals of two installations in one organization count one after the other.
    await lockTenantQuota(txCtx, { organizationId, key: 'serviceAccount' });
    requireTenantQuota(ctx, 'serviceAccount', await countActiveServiceAccounts(txCtx, { organizationId }));

    const { stamps, decision } = await approveLtiInstallation(txCtx, { id, organizationId, by: ctx.var.actor.id });
    return { ...found, account: { ...found.account, status: 'active' as const, ...stamps }, installation: { ...found.installation, ...decision } };
  });
  invalidateCache.serviceAccount(approved.account);

  log.info('LTI installation approved', { installationId: id, organizationId });
  return withActorRef(ctx, toLtiInstallation(approved));
}

const changedValues = <T>(next: T[] | undefined, stored: T[]) => {
  if (!next) return undefined;
  const [a, b] = [new Set(next), new Set(stored)];
  return a.size === b.size && [...a].every((value) => b.has(value)) ? undefined : next;
};

/**
 * Updates released fields, granted scopes, or allowed channel types on an approved LTI installation; unchanged values skip writes.
 * @throws AppError 400 (unrequested field/scope), 404 (not found), or 409 (`lti_installation_not_approved`).
 */
export async function updateLtiInstallationOp(ctx: UserContext & OrgContext, id: string, changes: UpdateLtiInstallationInput) {
  const { organizationId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const updated = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockLtiInstallation(txCtx, { id, organizationId });
    if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
    if (found.account.status === 'pending') throw new AppError(409, 'lti_installation_not_approved', 'warn', { meta: { installationId: id } });
    if (changes.releasedFields) requireFieldsRequested(found, changes.releasedFields);
    if (changes.grantedScopes) requireScopesGrantable(found, changes.grantedScopes);
    const grants = {
      releasedFields: changedValues(changes.releasedFields, found.installation.releasedFields),
      grantedScopes: changedValues(changes.grantedScopes, found.installation.grantedScopes),
      channelTypes: changedValues(changes.channelTypes, found.installation.channelTypes),
    };
    if (!grants.releasedFields && !grants.grantedScopes && !grants.channelTypes) return found;
    const written = await updateLtiInstallation(txCtx, { id, ...grants, by: ctx.var.actor.id });
    return { ...found, installation: { ...found.installation, ...written } };
  });

  const { releasedFields, grantedScopes, channelTypes } = updated.installation;
  log.info('LTI installation updated', { installationId: id, organizationId, releasedFields, grantedScopes, channelTypes });
  return withActorRef(ctx, toLtiInstallation(updated));
}

/**
 * Deletes an LTI installation in any state (including rejecting pending ones) along with its service account and tabs.
 * @throws AppError 404 when the installation does not exist in the organization.
 */
export async function deleteLtiInstallationOp(ctx: UserContext & OrgContext, id: string) {
  const { organizationId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const deleted = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockLtiInstallation(txCtx, { id, organizationId });
    if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
    await deleteOrganizationLtiRegistration(txCtx, { id: found.client.id, organizationId });
    return found;
  });
  invalidateCache.serviceAccount(deleted.account);

  log.info('LTI installation deleted', { installationId: id, organizationId, clientId: deleted.client.id, status: deleted.account.status });
}
