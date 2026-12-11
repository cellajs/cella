// review status:unreviewed

import { appConfig, hierarchy } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import type { RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { challengeRefusal, setServiceActor, unauthorized } from '#/middlewares/guard/machine-guard';
import { routeTarget } from '#/middlewares/guard/route-target';
import { machineBurstLimiter } from '#/middlewares/rate-limiter/limiters';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import { linkContext, ltiTabRefusal } from '#/modules/lti-platform/helpers/context-channel';
import { findLtiChannelTabs, findLtiInstallation } from '#/modules/lti-platform/lti-platform-queries';
import { bearerChallenge, type ResourceRef } from '#/modules/oauth-server/resources';
import { bearerJwtFrom, type VerifiedAccessToken, verifyAccessToken } from '#/modules/oauth-server/verify-access-token';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';

const dbCtx = { var: { db: baseDb } };

/** Reads the installation at every use: a disable or withdrawn scope stops the token at its next request. */
const resolveInstallationToken = async (token: VerifiedAccessToken) => {
  if (token.kind !== 'installation') throw unauthorized('lti_installation_token_required');
  const found = await findLtiInstallation(dbCtx, { id: token.actorId, tenantId: token.tenantId });
  if (!found || found.client.id !== token.clientId || found.account.status === 'pending') throw unauthorized('lti_installation_unknown');
  if (found.account.status !== 'active') throw unauthorized('service_account_disabled');
  if (!token.scopes.every((scope) => found.installation.grantedScopes.includes(scope))) throw unauthorized('lti_scope_withdrawn');
  updateLastSeenAt(found.account.id);
  return found;
};

/**
 * The least privileged role in the path's channel, if it is an LTI context and the installation's tab in exactly that
 * channel opens. Nothing is stored: a closed tab or a deleted channel takes the role away at the next request.
 * An empty result makes the tenant refuse the actor with a 403, before the route validates its path.
 */
const contextBindings = async (installationId: string, tenantId: string, ctx: RequestContext): Promise<RoleBinding[]> => {
  const channelType = appConfig.channelEntityTypes.find((type) => type === ctx.req.param('channelType'));
  const [channelId, organizationId] = [ctx.req.param('channelId')?.toLowerCase(), ctx.req.param('organizationId')?.toLowerCase()];
  if (!channelType || !channelId || !organizationId || !isUuid(channelId) || !isUuid(organizationId)) return [];
  const tabs = await findLtiChannelTabs(dbCtx, { tenantId, channelId, order: 'asc' });
  const tab = tabs.find(
    ({ resourceLink: link }) => link.installationId === installationId && link.organizationId === organizationId && link.channelType === channelType,
  );
  if (!tab || !linkContext(tab.resourceLink)) return [];
  const archivedChannelIds = await loadArchivedChannelIds(dbCtx, { tenantId, organizationId });
  if (ltiTabRefusal({ link: tab.resourceLink, account: tab.account, installation: tab.installation, archivedChannelIds })) return [];
  return [{ channelType, channelId, organizationId, role: hierarchy.getLeastPrivilegedRole(channelType) }];
};

/** Admits only an LTI installation's token bound to the route's tenant; any other proof gets a 401. */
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
    const target = routeTarget(ctx);
    const ref: ResourceRef = { type: 'api', tenantId: target.tenantId };
    const jwt = bearerJwtFrom(ctx);
    if (!jwt) {
      ctx.header('WWW-Authenticate', bearerChallenge(ref));
      throw unauthorized('access_token_required');
    }
    const { found, scopes } = await challengeRefusal(ctx, ref, async () => {
      const token = await verifyAccessToken(jwt, { tenantId: target.tenantId });
      return { found: await resolveInstallationToken(token), scopes: token.scopes };
    });
    const proof = { type: 'access_token', id: found.client.id } as const;
    await setServiceActor(ctx, { ...found.account, bindings: [] }, scopes, proof);
    ctx.set('ltiInstallation', found);
    // The burst limit counts the request before a path it names costs a read
    return machineBurstLimiter(ctx, async () => {
      const bindings = await contextBindings(found.account.id, found.account.tenantId, ctx);
      await setServiceActor(ctx, { ...found.account, bindings }, scopes, proof);
      await next();
    });
  },
);
