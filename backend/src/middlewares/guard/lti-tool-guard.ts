// review:unreviewed

import { appConfig, hierarchy } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import type { RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { challengeRejection, setServiceActor, unauthorized } from '#/middlewares/guard/machine-guard';
import { routeOrganizationId } from '#/middlewares/guard/route-organization-id';
import { machineBurstLimiter } from '#/middlewares/rate-limiter/limiters';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import { linkContext, ltiTabBlockReason } from '#/modules/lti-platform/helpers/context-channel';
import { findLtiChannelTabs, findLtiInstallation } from '#/modules/lti-platform/lti-platform-queries';
import { bearerChallenge, type ResourceRef } from '#/modules/oauth-server/resources';
import { bearerJwtFrom, type VerifiedAccessToken, verifyAccessToken } from '#/modules/oauth-server/verify-access-token';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';

const dbCtx = { var: { db: baseDb } };

/** Reads the installation at every use: a disable or withdrawn scope stops the token at its next request. */
const resolveInstallationToken = async (token: VerifiedAccessToken) => {
  if (token.kind !== 'installation') throw unauthorized('lti_installation_token_required');
  const found = await findLtiInstallation(dbCtx, { id: token.actorId, organizationId: token.organizationId });
  if (!found || found.client.id !== token.clientId || found.account.status === 'pending') throw unauthorized('lti_installation_unknown');
  if (found.account.status !== 'active') throw unauthorized('service_account_disabled');
  if (!token.scopes.every((scope) => found.installation.grantedScopes.includes(scope))) throw unauthorized('lti_scope_withdrawn');
  updateLastSeenAt(found.account.id);
  return found;
};

/**
 * Least-privileged role in the path's channel if it is an LTI context with an open tab for this installation.
 * Computed per request (nothing stored); returning empty causes the tenant guard to reject with 403.
 */
const contextBindings = async (installationId: string, organizationId: string, ctx: RequestContext): Promise<RoleBinding[]> => {
  const channelType = appConfig.channelEntityTypes.find((type) => type === ctx.req.param('channelType'));
  const channelId = ctx.req.param('channelId')?.toLowerCase();
  if (!channelType || !channelId || !isUuid(channelId)) return [];
  const tabs = await findLtiChannelTabs(dbCtx, { organizationId, channelId, direction: 'asc' });
  const tab = tabs.find(
    ({ resourceLink: link }) => link.installationId === installationId && link.organizationId === organizationId && link.channelType === channelType,
  );
  if (!tab || !linkContext(tab.resourceLink)) return [];
  const archivedChannelIds = await loadArchivedChannelIds(dbCtx, organizationId);
  if (ltiTabBlockReason({ link: tab.resourceLink, account: tab.account, installation: tab.installation, archivedChannelIds })) return [];
  return [{ channelType, channelId, organizationId, role: hierarchy.getLeastPrivilegedRole(channelType) }];
};

/** Admits only an LTI installation's token bound to the route's organization; any other proof gets a 401. */
export const ltiToolGuard = xMiddleware(
  {
    functionName: 'ltiToolGuard',
    type: 'x-guard',
    errors: [401],
    security: [{ oauth2: [] }],
    provides: ['actor'],
    limiters: [machineBurstLimiter],
    name: 'LTI tool',
    description:
      'Works only with an access token of an installed LTI tool. The request acts as its installation in the LTI contexts where it has a tab that opens, within the scopes an admin granted.',
  },
  async (ctx, next) => {
    const organizationId = routeOrganizationId(ctx);
    const ref: ResourceRef = { type: 'api', organizationId };
    const jwt = bearerJwtFrom(ctx);
    if (!jwt) {
      ctx.header('WWW-Authenticate', bearerChallenge(ref));
      throw unauthorized('access_token_required');
    }
    const { found, scopes } = await challengeRejection(ctx, ref, async () => {
      const token = await verifyAccessToken(jwt, [ref]);
      return { found: await resolveInstallationToken(token), scopes: token.scopes };
    });
    const proof = { type: 'access_token', id: found.client.id } as const;
    await setServiceActor(ctx, { ...found.account, bindings: [] }, scopes, proof);
    ctx.set('ltiInstallation', found);
    // Apply burst limit before inspecting path-referenced channel rows.
    return machineBurstLimiter(ctx, async () => {
      const bindings = await contextBindings(found.account.id, organizationId, ctx);
      await setServiceActor(ctx, { ...found.account, bindings }, scopes, proof);
      await next();
    });
  },
);
