// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { findMemberships } from '#/middlewares/guard/membership-cache';
import { issueHandoffToken } from '#/modules/auth/core';
import { requireLtiTabOpens } from '#/modules/lti-platform/helpers/context-channel';
import { launchHint, launchTargetLinkUri } from '#/modules/lti-platform/helpers/launch-message';
import { opensFor } from '#/modules/lti-platform/helpers/tab-audience';
import { findLtiLaunchTarget } from '#/modules/lti-platform/lti-platform-queries';
import type { startLtiLaunchQuerySchema } from '#/modules/lti-platform/lti-platform-schema';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRejection } from '#/modules/tenants/tenant-serving';
import { membershipActorVars } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { log } from '#/utils/logger';

type LaunchedLink = Pick<LtiResourceLinkModel, 'organizationId' | 'channelType' | 'channelId' | 'audience'>;

/**
 * Checks who may launch a link by the person's own memberships, since the ID token carries the person's own access.
 * @returns The channel, and the person's memberships, which decide the launch's roles.
 * @throws AppError 404 when the link's tenant serves no one, the person may not read the channel, or is outside the
 *   tab's audience.
 */
export const readAsLauncher = async (personId: string, link: LaunchedLink) => {
  const tenant = await loadTenant(link.organizationId);
  if (!tenant || tenantRejection(tenant)) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  const { memberships } = await findMemberships(personId);
  const launcherCtx = {
    var: {
      db: baseDb,
      organizationId: link.organizationId,
      ...membershipActorVars(personId, memberships),
    },
  };
  const { entity } = await getValidChannel(launcherCtx, link.channelId, link.channelType, 'read');
  if (!opensFor(link.audience, { personId, memberships }, link.channelType, entity))
    throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  return { channel: entity, memberships };
};

/** The frame that replies to platform storage messages: the frame host. */
const storageTarget = '_parent';

/**
 * Starts a launch with a one-use record that the launch endpoint spends only in the caller's session.
 * @returns The LTI tool's login URL with the login initiation in its query: a tool must support GET (1EdTech Security
 *   Framework 1.0, 5.1.1.1).
 * @throws AppError 404 `not_found` for no such link or a caller who may not launch it.
 * @throws AppError 403 or 409 with the rejection type when the tab does not open (`requireLtiTabOpens`).
 */
export async function startLtiLaunchOp(ctx: UserContext & OrgContext, id: string, { preload }: z.infer<typeof startLtiLaunchQuerySchema>) {
  const { organizationId } = ctx.var;
  const target = await findLtiLaunchTarget(ctx, { resourceLinkId: id, organizationId });
  if (!target) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  const { client, resourceLink: link } = target;
  await readAsLauncher(ctx.var.user.id, link);
  requireLtiTabOpens({ ...target, link, archivedChannelIds: ctx.var.archivedChannelIds }, { resourceLinkId: link.id });

  const {
    id: recordId,
    rawToken,
    expiresAt,
  } = await issueHandoffToken(ctx, {
    kind: 'lti-launch',
    organizationId,
    createdBy: ctx.var.user.id,
    sessionId: ctx.var.session.id,
    ltiResourceLinkId: link.id,
  });
  const url = new URL(client.initiateLoginUri);
  const initiation = {
    iss: appConfig.oauthUrl,
    login_hint: recordId,
    lti_message_hint: launchHint({ rawToken, preload }),
    target_link_uri: launchTargetLinkUri(client),
    client_id: client.id,
    lti_deployment_id: target.account.id,
    lti_storage_target: storageTarget,
  };
  for (const [name, value] of Object.entries(initiation)) url.searchParams.set(name, value);

  log.info('LTI launch started', { resourceLinkId: link.id, installationId: link.installationId, organizationId, preload });
  return { url: url.href, expiresAt };
}
