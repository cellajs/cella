// review status:unreviewed

import { appConfig } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { readMemberships } from '#/middlewares/guard/membership-cache';
import { issueHandoffToken, readHandoffToken } from '#/modules/auth/core';
import { requireLtiTabOpens } from '#/modules/lti-platform/helpers/context-channel';
import { launchOrigins, launchTargetLinkUri, loginInitiationUrl } from '#/modules/lti-platform/helpers/launch-message';
import { opensFor } from '#/modules/lti-platform/helpers/tab-audience';
import { findLtiLaunchTarget } from '#/modules/lti-platform/lti-platform-queries';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { membershipActorVars } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

type LaunchedLink = Pick<LtiResourceLinkModel, 'tenantId' | 'organizationId' | 'channelType' | 'channelId' | 'audience'>;

/**
 * Checks who may launch a link by the person's own memberships, since the ID token carries the person's own access.
 * @returns The channel, and the person's memberships, which decide the launch's roles.
 * @throws AppError 404 when the link's tenant serves no one, the person may not read the channel, or is outside the
 *   tab's audience.
 */
export const readAsLauncher = async (personId: string, link: LaunchedLink) => {
  const tenant = await loadTenant(link.tenantId);
  if (!tenant || tenantRefusal(tenant)) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  const { memberships } = await readMemberships(personId);
  const launcherCtx = {
    var: {
      db: baseDb,
      tenantId: link.tenantId,
      organizationId: link.organizationId,
      ...membershipActorVars(personId, memberships),
    },
  };
  const { entity } = await getValidChannel(launcherCtx, link.channelId, link.channelType, 'read');
  if (!opensFor(link.audience, { personId, memberships }, link.channelType, entity))
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  return { channel: entity, memberships };
};

/**
 * Starts a launch with a one-use record that the launch endpoint spends only in the caller's session.
 * @throws AppError 404 `not_found` for no such link or a caller who may not launch it.
 * @throws AppError 403 or 409 with the refusal type when the tab does not open (`requireLtiTabOpens`).
 */
export async function startLtiLaunchOp(ctx: UserContext & OrgContext, id: string) {
  const { tenantId, organizationId } = ctx.var;
  const target = await findLtiLaunchTarget(ctx, { resourceLinkId: id, organizationId });
  if (!target) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  const link = target.resourceLink;
  await readAsLauncher(ctx.var.user.id, link);
  requireLtiTabOpens({ ...target, link, archivedChannelIds: ctx.var.archivedChannelIds }, { resourceLinkId: link.id });

  const { rawToken, expiresAt } = await issueHandoffToken(ctx, {
    kind: 'lti-launch',
    tenantId,
    createdBy: ctx.var.user.id,
    sessionId: ctx.var.session.id,
    ltiResourceLinkId: link.id,
  });
  const url = new URL(loginInitiationUrl);
  url.searchParams.set('token', rawToken);

  log.info('LTI launch started', { resourceLinkId: link.id, installationId: link.installationId, tenantId });
  return { url: url.href, expiresAt };
}

/** The frame that answers platform storage messages: the frame host. */
const storageTarget = '_parent';

/**
 * Builds the login initiation of a launch record without spending it (1EdTech Security Framework 1.0, 5.1.1.1).
 * `lti_storage_target` also goes in the query, where the LTI Client Side postMessages draft looks for it.
 * @throws AppError 401 `lti-launch_not_found` for a record spent, never issued or whose resource link is gone, 401
 *   `lti-launch_expired`.
 */
export async function initiateLtiLoginOp(rawToken: string) {
  const record = await readHandoffToken({ kind: 'lti-launch', rawToken });
  const target = record.ltiResourceLinkId
    ? await findLtiLaunchTarget({ var: { db: baseDb } }, { resourceLinkId: record.ltiResourceLinkId })
    : undefined;
  if (!target || target.resourceLink.tenantId !== record.tenantId)
    throw new AppError(401, 'lti-launch_not_found', 'warn', { meta: { tokenId: record.id } });

  const { client } = target;
  const action = new URL(client.initiateLoginUri);
  action.searchParams.set('lti_storage_target', storageTarget);
  return {
    action: action.href,
    // The LTI tool's login redirects through any of its origins to the issuer, on the app's origin.
    formOrigins: ["'self'", ...launchOrigins(client)],
    fields: {
      iss: appConfig.oauthUrl,
      login_hint: record.id,
      lti_message_hint: rawToken,
      target_link_uri: launchTargetLinkUri(client),
      client_id: client.id,
      lti_deployment_id: target.account.id,
      lti_storage_target: storageTarget,
    },
  };
}
