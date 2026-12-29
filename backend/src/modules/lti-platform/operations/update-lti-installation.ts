// review:unreviewed

import type { AccessScope } from 'shared';
import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { requestedFields } from '#/modules/lti-platform/helpers/platform-offer';
import type { LtiReleasableField } from '#/modules/lti-platform/lti-installations-db';
import { type LtiInstallationRecord, lockLtiInstallation, updateLtiInstallation } from '#/modules/lti-platform/lti-platform-queries';
import type { UpdateLtiInstallationInput } from '#/modules/lti-platform/lti-platform-schema';
import { toLtiInstallations } from '#/modules/lti-platform/operations/list-lti-installations';
import { getManagedServiceAccount } from '#/modules/service-accounts/operations/get-managed-service-account';
import { log } from '#/utils/logger';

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
  const [response] = await toLtiInstallations(ctx, [updated]);
  return response;
}

/** Rejects any personal field not requested by the LTI tool's claims with 400 `lti_field_not_requested`. */
function requireFieldsRequested({ client }: Pick<LtiInstallationRecord, 'client'>, releasedFields: LtiReleasableField[]) {
  const requested = requestedFields(client.ltiToolConfig.claims);
  const unrequested = releasedFields.find((field) => !requested.includes(field));
  if (unrequested) throw new AppError(400, 'lti_field_not_requested', 'warn', { meta: { field: unrequested } });
}

/** Rejects any scope not requested by the LTI tool or unsupported by the platform with 400 `lti_scope_not_grantable`. */
function requireScopesGrantable({ client }: Pick<LtiInstallationRecord, 'client'>, grantedScopes: AccessScope[]) {
  const rejected = grantedScopes.find((scope) => !client.requestedScopes?.includes(scope) || scope !== ltiNrps.accessScope);
  if (rejected) throw new AppError(400, 'lti_scope_not_grantable', 'warn', { meta: { scope: rejected } });
}

function changedValues<T>(next: T[] | undefined, stored: T[]) {
  if (!next) return undefined;
  const [a, b] = [new Set(next), new Set(stored)];
  return a.size === b.size && [...a].every((value) => b.has(value)) ? undefined : next;
}
