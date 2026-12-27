// review:unreviewed

import { z } from '@hono/zod-openapi';
import { Hono } from 'hono';
import type Provider from 'oidc-provider';
import { errors } from 'oidc-provider';
import { accessScopes, appConfig } from 'shared';
import { isCDNUrl } from 'shared/is-cdn-url';
import type { ConsentDetails } from 'shared/oauth-consent';
import { isOriginIn } from 'shared/utils/url-origin';
import { AppError } from '#/core/app-error';
import type { Env, RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { appErrorHandler } from '#/lib/error-handler';
import { dynamicBodyLimit } from '#/middlewares/body-limit';
import { setRequestId } from '#/middlewares/request-id';
import { findSession, getAuthCookie, requireStepUp } from '#/modules/auth/core';
import { clientKindOf } from '#/modules/oauth-server/adapter';
import { grantRejection } from '#/modules/oauth-server/grant-policy';
import { deleteProviderSession, findConsentOrganizationName, stampGrantSignIn } from '#/modules/oauth-server/oauth-server-queries';
import { parseResource } from '#/modules/oauth-server/resources';
import { runWithLogContext } from '#/utils/logger';

/** Consent form payload; omitting `accept` rejects consent. */
const decisionBodySchema = z.object({ accept: z.boolean().optional() });

/** Returns `logoUri` only if it matches the app origin or CDN (enforced by frontend CSP). */
const shownLogo = (logoUri?: string) => (logoUri && (isCDNUrl(logoUri) || isOriginIn(logoUri, [appConfig.frontendUrl])) ? logoUri : null);

/** Returns the host for HTTP(S) redirect URIs, or the stripped URI for custom schemes (RFC 8252 §7.1). */
const redirectTarget = (redirectUri: string) => {
  const url = new URL(redirectUri);
  if (url.protocol === 'http:' || url.protocol === 'https:') return url.host;
  url.search = '';
  url.hash = '';
  return url.href;
};

/** Response body returned with 401 when no user session is active. */
interface SignedOutConsentDetails extends Omit<ConsentDetails, 'user'> {
  user: null;
}

/** Creates the Hono app serving consent interaction routes under `/oauth/interaction/:uid`. */
export function createInteractionRoutes(provider: Provider): Hono<Env> {
  const app = new Hono<Env>();
  // Map expired or missing provider interactions to a 400 client error.
  app.onError((err, c) => appErrorHandler(err instanceof errors.SessionNotFound ? new AppError(400, 'oauth_consent_expired', 'info') : err, c));
  app.use(setRequestId);
  // Bind log context for per-IP client metadata fetch rate limiting.
  app.use((ctx, next) => runWithLogContext(ctx, next));
  // Enforce body size limits on interaction routes (outside oidc-provider's own routes).
  app.use(dynamicBodyLimit);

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

    if (!accept || details.rejection) {
      const redirectUrl = await provider.interactionResult(
        c.env.incoming,
        c.env.outgoing,
        { error: 'access_denied', error_description: details.rejection ?? 'The user denied access' },
        { mergeWithLastSubmission: false },
      );
      return c.json({ redirectUrl });
    }

    // Grants issue lasting access; require a recent step-up factor.
    const { proof, provenAt } = await requireStepUp({ var: { session, stepUpCookie: getAuthCookie(c, 'session-step-up') } }, 'factor');

    // Clear any existing provider session belonging to a different user.
    const previous = interaction.session;
    if (previous && previous.accountId !== user.id) {
      await deleteProviderSession({ var: { db: baseDb } }, { id: previous.cookie });
      interaction.session = undefined;
      await interaction.save(interaction.exp - Math.floor(Date.now() / 1000));
    }

    const existing = interaction.grantId ? await provider.Grant.find(interaction.grantId) : undefined;
    const grant = existing?.accountId === user.id && existing.clientId === clientId ? existing : new provider.Grant({ accountId: user.id, clientId });
    // Record scopes as both OIDC scopes and resource scopes on the grant.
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
  const rejection = user ? await grantRejection({ userId: user.id, clientId, organizationId: resource.organizationId }) : null;
  // User was deleted after session lookup; restart from sign-in.
  if (rejection === 'unknown_user') throw new AppError(401, 'no_session', 'warn');

  // Omit organization name for users outside the organization.
  const organization =
    user && rejection !== 'not_a_member'
      ? await findConsentOrganizationName({ var: { db: baseDb } }, { organizationId: resource.organizationId })
      : null;

  const shown: Omit<ConsentDetails, 'user'> = {
    // For CIMD clients, show only the URL host and omit logos to prevent spoofing and viewer IP leaks.
    client:
      clientKindOf(client) === 'cimd'
        ? { id: clientId, name: new URL(clientId).host, logoUri: null, kind: 'cimd' }
        : { id: clientId, name: client.clientName ?? clientId, logoUri: shownLogo(client.logoUri), kind: 'registered' },
    redirectHost: redirectTarget(String(interaction.params.redirect_uri)),
    scopes: requested,
    resource,
    organization,
    prompt: { name: interaction.prompt.name, reasons: interaction.prompt.reasons },
    rejection,
  };
  const details: ConsentDetails | SignedOutConsentDetails = user ? { ...shown, user: { id: user.id, name: user.name } } : { ...shown, user: null };
  return { signedIn, details, interaction, clientId };
}
