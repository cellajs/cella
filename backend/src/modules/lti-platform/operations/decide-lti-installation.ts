import type { AccessScope } from 'shared';
import type { DbContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { withActorRef } from '#/modules/actors/actor-refs';
import { requestedFields } from '#/modules/lti-platform/helpers/platform-offer';
import type { LtiReleasableField } from '#/modules/lti-platform/lti-installations-db';
import {
  approveLtiInstallation,
  deleteTenantLtiRegistration,
  type LtiInstallationGrants,
  type LtiInstallationRecord,
  lockLtiInstallation,
  updateLtiInstallationGrant,
} from '#/modules/lti-platform/lti-platform-queries';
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
 * Refuses a grant of a scope the LTI tool did not ask for in its registration, or that stands for no LTI service the
 * platform serves (`ltiNrps.accessScope`).
 * @throws AppError 400 `lti_scope_not_grantable` naming the first such scope.
 */
const requireScopesGrantable = ({ client }: Pick<LtiInstallationRecord, 'client'>, grantedScopes: AccessScope[]) => {
  const refused = grantedScopes.find((scope) => !client.requestedScopes?.includes(scope) || scope !== ltiNrps.accessScope);
  if (refused) throw new AppError(400, 'lti_scope_not_grantable', 'warn', { meta: { scope: refused } });
};

/**
 * Refuses a release of a personal field whose claims the LTI tool did not ask for in its registration.
 * @throws AppError 400 `lti_field_not_requested` naming the first such field.
 */
const requireFieldsRequested = ({ client }: Pick<LtiInstallationRecord, 'client'>, releasedFields: LtiReleasableField[]) => {
  const requested = requestedFields(client.ltiToolConfig.claims);
  const unrequested = releasedFields.find((field) => !requested.includes(field));
  if (unrequested) throw new AppError(400, 'lti_field_not_requested', 'warn', { meta: { field: unrequested } });
};

/**
 * Approves a pending installation: its service account becomes active, with no personal field released, no access
 * scope granted and no channel type allowed until an update sets them. Who may decide is who may manage the
 * installation's service account (`getManagedServiceAccount`).
 * @throws AppError 403 when the tenant's service account quota is spent, and what `getManagedServiceAccount` and
 *   `lockPendingInstallation` throw.
 */
export async function approveLtiInstallationOp(ctx: UserContext, id: string) {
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

/** The new list when it holds other values than the stored one, whatever their order; undefined when it holds the same. */
const changedValues = <T>(next: T[] | undefined, stored: T[]) => {
  if (!next) return undefined;
  const [a, b] = [new Set(next), new Set(stored)];
  return a.size === b.size && [...a].every((value) => b.has(value)) ? undefined : next;
};

/**
 * Changes the personal fields an approved installation's launches and member rows may carry, the access scopes its own
 * tokens may carry, or the channel types it may get a tab in. Each field and scope is one the LTI tool asked for; what
 * is already stored writes nothing. A token minted before rests on the scopes it carries: one that loses a scope is
 * refused at its next request, by the guard. Its tabs in a channel type taken away stay as they are and stop opening
 * (`ltiTabClosure`). Who may change them is who may approve.
 * @throws AppError 400 `lti_field_not_requested` or `lti_scope_not_grantable`, 404 `not_found` for no LTI installation
 *   of the tenant, 409 `lti_installation_not_approved` while it waits for an approval, and what
 *   `getManagedServiceAccount` throws.
 */
export async function updateLtiInstallationOp(ctx: UserContext, id: string, changes: LtiInstallationGrants) {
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
    const written = await updateLtiInstallationGrant(txCtx, { id, ...grants, by: ctx.var.actor.id });
    return { ...found, installation: { ...found.installation, ...written } };
  });

  const { releasedFields, grantedScopes, channelTypes } = updated.installation;
  log.info('LTI installation updated', { installationId: id, tenantId, releasedFields, grantedScopes, channelTypes });
  return withActorRef(ctx, toLtiInstallation(updated));
}

/**
 * Deletes an installation in any state, a waiting one when an admin rejects it: its registration private to the
 * tenant, and with it the service account, its side row, its tabs and their live launch records. Its tokens rest on the
 * installation, which the guard reads at every request. Its account is not kept the way a connection's import account
 * is: its routes only read, and no row names it as its writer.
 * @throws AppError 404 `not_found` for no LTI installation of the tenant, and what `getManagedServiceAccount` throws.
 */
export async function deleteLtiInstallationOp(ctx: UserContext, id: string) {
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
