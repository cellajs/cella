// review:unreviewed

import type { AccessScope } from 'shared';
import type { DbContext, OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { requestedFields } from '#/modules/lti-platform/helpers/platform-offer';
import type { LtiReleasableField } from '#/modules/lti-platform/lti-installations-db';
import {
  approveLtiInstallation,
  deleteTenantLtiRegistration,
  type LtiInstallationRecord,
  lockLtiInstallation,
  updateLtiInstallation,
} from '#/modules/lti-platform/lti-platform-queries';
import type { UpdateLtiInstallationInput } from '#/modules/lti-platform/lti-platform-schema';
import { toLtiInstallation } from '#/modules/lti-platform/operations/get-lti-installations';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { countActiveServiceAccounts } from '#/modules/service-accounts/service-accounts-queries';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';
import { log } from '#/utils/logger';

/**
 * The pending installation a decision is about, locked in the caller's transaction.
 * @throws AppError 404 `not_found` for no LTI installation of the tenant, 409 `lti_installation_not_pending` once
 *   decided.
 */
const lockPendingInstallation = async (txCtx: DbContext, { id, tenantId }: { id: string; tenantId: string }) => {
  const found = await lockLtiInstallation(txCtx, { id, tenantId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  if (found.account.status !== 'pending') throw new AppError(409, 'lti_installation_not_pending', 'warn', { meta: { installationId: id } });
  return found;
};

/**
 * Refuses a scope the LTI tool did not ask for, or one that stands for no LTI service the platform serves.
 * @throws AppError 400 `lti_scope_not_grantable` naming the first such scope.
 */
const requireScopesGrantable = ({ client }: Pick<LtiInstallationRecord, 'client'>, grantedScopes: AccessScope[]) => {
  const refused = grantedScopes.find((scope) => !client.requestedScopes?.includes(scope) || scope !== ltiNrps.accessScope);
  if (refused) throw new AppError(400, 'lti_scope_not_grantable', 'warn', { meta: { scope: refused } });
};

/**
 * Refuses a personal field whose claims the LTI tool did not ask for.
 * @throws AppError 400 `lti_field_not_requested` naming the first such field.
 */
const requireFieldsRequested = ({ client }: Pick<LtiInstallationRecord, 'client'>, releasedFields: LtiReleasableField[]) => {
  const requested = requestedFields(client.ltiToolConfig.claims);
  const unrequested = releasedFields.find((field) => !requested.includes(field));
  if (unrequested) throw new AppError(400, 'lti_field_not_requested', 'warn', { meta: { field: unrequested } });
};

/**
 * Approves a pending installation with no personal field released, no access scope granted and no channel type allowed.
 * @throws AppError 403 when the tenant's service account quota is spent, and what `getManagedServiceAccount` and
 *   `lockPendingInstallation` throw.
 */
export async function approveLtiInstallationOp(ctx: UserContext & OrgContext, id: string) {
  const { tenantId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const approved = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockPendingInstallation(txCtx, { id, tenantId });
    requireTenantQuota(ctx, 'serviceAccount', await countActiveServiceAccounts(txCtx, { tenantId }));

    const { stamps, decision } = await approveLtiInstallation(txCtx, { id, tenantId, by: ctx.var.actor.id });
    return { ...found, account: { ...found.account, status: 'active' as const, ...stamps }, installation: { ...found.installation, ...decision } };
  });
  invalidateCache.serviceAccount(approved.account);

  log.info('LTI installation approved', { installationId: id, tenantId });
  return withActorRef(ctx, toLtiInstallation(approved));
}

const changedValues = <T>(next: T[] | undefined, stored: T[]) => {
  if (!next) return undefined;
  const [a, b] = [new Set(next), new Set(stored)];
  return a.size === b.size && [...a].every((value) => b.has(value)) ? undefined : next;
};

/**
 * Replaces the released personal fields, granted access scopes or allowed channel types of an approved installation.
 * A token that loses a scope is refused at its next request; tabs in a channel type taken away stop opening.
 * Values already stored write nothing.
 * @throws AppError 400 `lti_field_not_requested` or `lti_scope_not_grantable`, 404 `not_found` for no LTI installation
 *   of the tenant, 409 `lti_installation_not_approved` while it waits for an approval, and what
 *   `getManagedServiceAccount` throws.
 */
export async function updateLtiInstallationOp(ctx: UserContext & OrgContext, id: string, changes: UpdateLtiInstallationInput) {
  const { tenantId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const updated = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockLtiInstallation(txCtx, { id, tenantId });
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
  log.info('LTI installation updated', { installationId: id, tenantId, releasedFields, grantedScopes, channelTypes });
  return withActorRef(ctx, toLtiInstallation(updated));
}

/**
 * Deletes an installation in any state with its service account and tabs; rejecting a pending one is this delete.
 * Its tokens are refused at their next request: the guard reads the installation at every request.
 * @throws AppError 404 `not_found` for no LTI installation of the tenant, and what `getManagedServiceAccount` throws.
 */
export async function deleteLtiInstallationOp(ctx: UserContext & OrgContext, id: string) {
  const { tenantId } = ctx.var;
  await getManagedServiceAccount(ctx, id);

  const deleted = await ctx.var.db.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const found = await lockLtiInstallation(txCtx, { id, tenantId });
    if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
    await deleteTenantLtiRegistration(txCtx, { id: found.client.id, tenantId });
    return found;
  });
  invalidateCache.serviceAccount(deleted.account);

  log.info('LTI installation deleted', { installationId: id, tenantId, clientId: deleted.client.id, status: deleted.account.status });
}
