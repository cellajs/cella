import type { Context } from 'hono';
import { appConfig, hierarchy } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { routeTarget } from '#/middlewares/guard/route-target';
import { challengeRefusal, setServiceActor, unauthorized } from '#/middlewares/guard/service-guard';
import { serviceBurstLimiter } from '#/middlewares/rate-limiter/limiters';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import { linkContext, ltiTabClosure } from '#/modules/lti-platform/helpers/context-channel';
import { findLtiChannelTabs, findLtiInstallation } from '#/modules/lti-platform/lti-platform-queries';
import { bearerChallenge, type ResourceRef } from '#/modules/oauth-server/resources';
import { bearerJwtFrom, type VerifiedAccessToken, verifyAccessToken } from '#/modules/oauth-server/verify-access-token';
import type { RoleBinding } from '#/modules/service-accounts/service-accounts-schema';

const dbCtx = { var: { db: baseDb } };

/**
 * An installed LTI tool's token: its installation, read at every use, must still be the approved, active one of the
 * registration the token was issued to, and still hold every scope the token carries. A disable, or a scope an admin
 * takes away, stops the token at its next request in every process.
 */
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
 * The access the installation's tab in the channel in the route's path implies, read at every request: the least
 * privileged role of the channel's type, when the installation has a tab in exactly that channel of the route's
 * organization, its id compared whatever its case, that opens (`ltiTabClosure`), and the channel is an LTI context
 * (`linkContext`). A tab in a channel above or below gives nothing. Nothing is stored: a tab switched off, a withdrawn
 * channel type or a deleted channel takes it away at the next request, and an archive once this process reads the
 * organization's archived channels again. Those are read only for a channel the installation has a tab in. A path that
 * names no such channel, or a channel type the app does not have, binds nothing: the tenant then refuses the actor with
 * a 403, before the route validates its path.
 */
const contextBindings = async (installationId: string, tenantId: string, ctx: Context<Env>): Promise<RoleBinding[]> => {
  const channelType = appConfig.channelEntityTypes.find((type) => type === ctx.req.param('channelType'));
  const [channelId, organizationId] = [ctx.req.param('channelId')?.toLowerCase(), ctx.req.param('organizationId')?.toLowerCase()];
  if (!channelType || !channelId || !organizationId || !isUuid(channelId) || !isUuid(organizationId)) return [];
  const tabs = await findLtiChannelTabs(dbCtx, { tenantId, channelId, order: 'asc' });
  const tab = tabs.find(
    ({ resourceLink: link }) => link.installationId === installationId && link.organizationId === organizationId && link.channelType === channelType,
  );
  if (!tab || !linkContext(tab.resourceLink)) return [];
  const archivedChannelIds = await loadArchivedChannelIds(dbCtx, { tenantId, organizationId });
  if (ltiTabClosure({ link: tab.resourceLink, account: tab.account, installation: tab.installation, archivedChannelIds })) return [];
  return [{ channelType, channelId, organizationId, role: hierarchy.getLeastPrivilegedRole(channelType) }];
};

/**
 * The guard of the routes an installed LTI tool calls as itself (`ltiMemberRoutes`), each for the LTI context in its
 * path: only a token of an LTI installation, verified locally and bound to this route's tenant. The request acts as
 * the installation's service account with the binding its tab there implies (`contextBindings`), masked by the token's
 * scopes, and carries the installation. Every other proof is refused, a person's token and an API key
 * included.
 */
export const ltiToolGuard = xMiddleware(
  {
    functionName: 'ltiToolGuard',
    type: 'x-guard',
    errors: [401],
    security: [{ oauth2: [] }],
    provides: ['actor'],
    limiters: [serviceBurstLimiter],
    name: 'LTI tool',
    description:
      'Works only with an access token of an installed LTI tool. The request acts as its installation in the LTI contexts where it has a tab that opens, within the scopes an admin granted.',
  },
  async (ctx, next) => {
    const target = routeTarget(ctx);
    const ref: ResourceRef = { face: 'api', tenantId: target.tenantId };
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
    return serviceBurstLimiter(ctx, async () => {
      const bindings = await contextBindings(found.account.id, found.account.tenantId, ctx);
      await setServiceActor(ctx, { ...found.account, bindings }, scopes, proof);
      await next();
    });
  },
);
