// review:unreviewed

import { z } from '@hono/zod-openapi';
import { Hono } from 'hono';
import type Provider from 'oidc-provider';
import { errors } from 'oidc-provider';
import { accessScopes, appConfig } from 'shared';
import { isCDNUrl } from 'shared/is-cdn-url';
import type { ConsentDetails } from 'shared/oauth-consent';
import { isOriginIn } from 'shared/utils/url-origin';
import type { Env, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { appErrorHandler } from '#/lib/error';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { setRequestId } from '#/middlewares/request-id';
import { findSession, getAuthCookie, requireStepUp } from '#/modules/auth/core';
import { clientKindOf } from '#/modules/oauth-server/adapter';
import { grantRefusal } from '#/modules/oauth-server/grant-policy';
import { deleteProviderSession, findConsentOrganizationName, stampGrantSignIn } from '#/modules/oauth-server/oauth-server-queries';
import { parseResource } from '#/modules/oauth-server/resources';
import { runWithLogContext } from '#/utils/logger';

/** The consent page's decision; a missing `accept` refuses. */
const decisionBodySchema = z.object({ accept: z.boolean().optional() });

/** A registered app's logo, null unless it is on the app's own origin or CDN: the frontend's CSP loads images from no other host. */
const shownLogo = (logoUri?: string) => (logoUri && (isCDNUrl(logoUri) || isOriginIn(logoUri, [appConfig.frontendUrl])) ? logoUri : null);

/** A web redirect's host, or the URI without its query for a private-use scheme (RFC 8252 7.1), often hostless. */
const redirectTarget = (redirectUri: string) => {
  const url = new URL(redirectUri);
  if (url.protocol === 'http:' || url.protocol === 'https:') return url.host;
  url.search = '';
  url.hash = '';
  return url.href;
};

/** The details route's 401 body: no session is present, and the page sends the person to sign in. */
interface SignedOutConsentDetails extends Omit<ConsentDetails, 'user'> {
  user: null;
}

/** The consent routes, under `/oauth/interaction/<uid>`: the path the provider scopes its interaction cookie to. */
export function createInteractionsApp(provider: Provider): Hono<Env> {
  const app = new Hono<Env>();
  // An interaction this browser no longer holds (expired, or ended by a sign-out) is a refusal, not a fault.
  app.onError((err, c) => appErrorHandler(err instanceof errors.SessionNotFound ? new AppError(400, 'oauth_consent_expired', 'info') : err, c));
  app.use(setRequestId);
  // Consent may fetch the client's metadata document: the fetch budget in `server.ts` charges the request bound here.
  app.use((ctx, next) => runWithLogContext(ctx, next));
  // The provider caps only its own routes' bodies, and the decision below is parsed for any Content-Type.
  app.use(dynamicBodyLimit);

  /** The provider sends the browser here; the React consent page takes over and calls the JSON routes below. */
  app.get('/oauth/interaction/:uid', (c) => c.redirect(`${appConfig.frontendUrl}/auth/consent?uid=${c.req.param('uid')}`));

  app.get('/oauth/interaction/:uid/details', async (c) => {
    const { signedIn, details } = await loadInteraction(provider, c);
    return c.json(details, signedIn ? 200 : 401);
  });

  app.post('/oauth/interaction/:uid/consent', async (c) => {
    const { signedIn, details, interaction, clientId } = await loadInteraction(provider, c);
    if (!signedIn) throw new AppError(401, 'no_session', 'warn');
    const { user, session } = signedIn;
    const decision = decisionBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!decision.success) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'Invalid body' } });
    const { accept } = decision.data;

    if (!accept || details.refusal) {
      const redirectUrl = await provider.interactionResult(
        c.env.incoming,
        c.env.outgoing,
        { error: 'access_denied', error_description: details.refusal ?? 'The user refused' },
        { mergeWithLastSubmission: false },
      );
      return c.json({ redirectUrl });
    }

    // A grant hands a client lasting access: it needs a second factor proven on this session.
    const { proof, provenAt } = await requireStepUp({ var: { session, stepUpCookie: getAuthCookie(c, 'session-step-up') } }, 'factor');

    // A provider session of another user in this browser ends; the resume signs this user in to a fresh one.
    const previous = interaction.session;
    if (previous && previous.accountId !== user.id) {
      await deleteProviderSession({ var: { db: baseDb } }, { id: previous.cookie });
      interaction.session = undefined;
      await interaction.save(interaction.exp - Math.floor(Date.now() / 1000));
    }

    // The browser's earlier grant for this client carries on only when it is this user's own.
    const existing = interaction.grantId ? await provider.Grant.find(interaction.grantId) : undefined;
    const grant = existing?.accountId === user.id && existing.clientId === clientId ? existing : new provider.Grant({ accountId: user.id, clientId });
    // Entity scopes are both the provider's scopes and the resource's: the grant records them in both forms.
    const scope = details.scopes.join(' ');
    grant.addOIDCScope(scope);
    grant.addResourceScope(String(interaction.params.resource), scope);
    const grantId = await grant.save();
    await stampGrantSignIn(
      { var: { db: baseDb } },
      { grantId, authMethod: session.authMethod, connectionId: session.connectionId, proof, authTime: provenAt },
    );

    const redirectUrl = await provider.interactionResult(
      c.env.incoming,
      c.env.outgoing,
      { login: { accountId: user.id, remember: false }, consent: { grantId } },
      { mergeWithLastSubmission: true },
    );
    return c.json({ redirectUrl });
  });

  return app;
}

async function loadInteraction(provider: Provider, c: RequestContext) {
  const interaction = await provider.interactionDetails(c.env.incoming, c.env.outgoing);
  const clientId = String(interaction.params.client_id);
  const client = await provider.Client.find(clientId);
  if (!client) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'unknown_client' } });

  const resource = parseResource(String(interaction.params.resource ?? ''));
  if (!resource) throw new AppError(400, 'invalid_request', 'warn', { meta: { reason: 'invalid_target' } });

  const requested = accessScopes.parse(String(interaction.params.scope ?? '')).filter((scope) => accessScopes.offered.includes(scope));

  const signedIn = await findSession(c);
  const user = signedIn?.user ?? null;
  const refusal = user ? await grantRefusal({ userId: user.id, clientId, tenantId: resource.tenantId }) : null;
  // The session's user is gone since the session was read: consent starts over from sign-in.
  if (refusal === 'unknown_user') throw new AppError(401, 'no_session', 'warn');

  // The name comes from the server and is never shown to someone outside the tenant.
  const organization =
    user && refusal !== 'not_a_member' ? await findConsentOrganizationName({ var: { db: baseDb } }, { userId: user.id, resource }) : null;

  const shown: Omit<ConsentDetails, 'user'> = {
    // A metadata document's author could claim any name, and a logo would show them each viewer's IP address.
    client:
      clientKindOf(client) === 'cimd'
        ? { id: clientId, name: new URL(clientId).host, logoUri: null, kind: 'cimd' }
        : { id: clientId, name: client.clientName ?? clientId, logoUri: shownLogo(client.logoUri), kind: 'registered' },
    redirectHost: redirectTarget(String(interaction.params.redirect_uri)),
    scopes: requested,
    resource,
    organization,
    prompt: { name: interaction.prompt.name, reasons: interaction.prompt.reasons },
    refusal,
  };
  const details: ConsentDetails | SignedOutConsentDetails = user ? { ...shown, user: { id: user.id, name: user.name } } : { ...shown, user: null };
  return { signedIn, details, interaction, clientId };
}
