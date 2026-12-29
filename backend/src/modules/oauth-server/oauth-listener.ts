// review:unreviewed

import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type Provider from 'oidc-provider';
import { servicePaths } from 'shared';
import { createHealthEndpoint } from 'shared/service/health-endpoint';
import type { Env } from '#/core/context';
import { baseDb } from '#/db/db';
import { env } from '#/env';
import { appErrorHandler } from '#/lib/error-handler';
import { gradeDatabase, type HealthComponent } from '#/lib/health-grades';
import { setRequestId } from '#/middlewares/request-id';
import { instrumentRequest } from '#/middlewares/request-middlewares';
import { createLtiIssuerRoutes } from '#/modules/lti-platform/issuer-routes';
import { createInteractionRoutes } from '#/modules/oauth-server/interaction-routes';
import { currentSigningKeyId } from '#/modules/oauth-server/keystore';
import { runWithLogContext } from '#/utils/logger';

const oauthMount = servicePaths.oauth;

type Listener = (req: IncomingMessage, res: ServerResponse) => void;

/** One Node request listener for the whole OAuth service. */
export function createOauthListener(provider: Provider): Listener {
  const oidc = withAmbientRequest(provider.callback());
  const interactions = getRequestListener(createInteractionRoutes(provider).fetch);
  const lti = getRequestListener(createLtiIssuerRoutes(provider).fetch);
  const health = getRequestListener(createHealthEndpoint({ version: env.RELEASE_SHA, components: healthComponents }).fetch);

  return (req, res) => {
    const url = req.url ?? '/';
    if (url === '/health' || url.startsWith('/health?') || url === `${oauthMount}/health` || url.startsWith(`${oauthMount}/health?`)) {
      req.url = url.replace(oauthMount, '');
      void health(req, res);
      return;
    }
    if (url.startsWith(`${oauthMount}/interaction/`)) {
      void interactions(req, res);
      return;
    }
    if (url.startsWith(`${oauthMount}/lti/`)) {
      void lti(req, res);
      return;
    }
    if (url === oauthMount || url.startsWith(`${oauthMount}/`) || url.startsWith(`${oauthMount}?`)) {
      // The provider takes paths relative to the mount and rebuilds absolute URLs from `originalUrl`.
      Object.assign(req, { originalUrl: url });
      req.url = url.slice(oauthMount.length) || '/';
      oidc(req, res);
      return;
    }
    res.statusCode = 404;
    res.end();
  };
}

/** Wraps an oidc-provider handler in Hono log context for per-IP fetch limiting while passing raw Node req/res through. */
function withAmbientRequest(handle: (req: IncomingMessage, res: ServerResponse) => unknown): Listener {
  const app = new Hono<Env>();
  app.onError(appErrorHandler);
  app.use(instrumentRequest);
  app.use(setRequestId);
  app.use((ctx, next) => runWithLogContext(ctx, next));
  app.all('*', async (c) => {
    await handle(c.env.incoming, c.env.outgoing);
    // The span reads its status from this marker: the provider wrote the response to `outgoing` itself.
    const sent = new Response(null, { status: c.env.outgoing.statusCode, headers: RESPONSE_ALREADY_SENT.headers });
    // Reading `body` makes node-server see the marker: it would write the headers of an unread `Response` again.
    void sent.body;
    return sent;
  });
  const listener = getRequestListener(app.fetch, { autoCleanupIncoming: false });
  return (req, res) => void listener(req, res);
}

/** Checks database connectivity and signing key availability for `?depth=full` health checks. */
async function healthComponents(): Promise<Record<string, HealthComponent>> {
  const components: Record<string, HealthComponent> = {};
  let hasSigningKey = false;
  try {
    await baseDb.execute(sql`select 1`);
    components.database = gradeDatabase(true);
    hasSigningKey = (await currentSigningKeyId()) !== undefined;
  } catch {
    components.database ??= gradeDatabase(false);
  }
  components.signingKey = hasSigningKey ? { status: 'healthy' } : { status: 'unhealthy', reason: 'signing_key_missing' };
  return components;
}
