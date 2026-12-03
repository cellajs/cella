import type { IncomingMessage, ServerResponse } from 'node:http';
import process from 'node:process';
import { getRequestListener } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type Provider from 'oidc-provider';
import { servicePaths } from 'shared';
import { createHealthApp, type FullHealth } from 'shared/service/health-app';
import type { Env } from '#/core/context';
import { baseDb } from '#/db/db';
import { env } from '#/env';
import { appErrorHandler } from '#/lib/error';
import { type HealthComponent, mapDatabaseComponent, rollupStatus } from '#/lib/health-helpers';
import { createLtiIssuerApp } from '#/modules/lti-platform/issuer-routes';
import { createInteractionsApp } from '#/modules/oauth-server/interactions';
import { currentSigningKeyId } from '#/modules/oauth-server/keystore';
import { runWithLogContext } from '#/utils/logger';

const oauthMount = servicePaths.oauth;

/** The `?depth=full` diagnostics, in the API's component shape: the store answers and a signing key exists, else 503. */
async function probeHealth(): Promise<FullHealth> {
  const components: Record<string, HealthComponent> = {};
  const startedAt = Date.now();
  let signingKey = false;
  try {
    await baseDb.execute(sql`select 1`);
    components.database = mapDatabaseComponent(true, Date.now() - startedAt);
    signingKey = (await currentSigningKeyId()) !== undefined;
  } catch {
    // The store did not answer, or the key query it reached first did not: reported below.
    components.database ??= mapDatabaseComponent(false, null);
  }
  components.signingKey = signingKey
    ? { status: 'healthy', checkedVia: 'local' }
    : { status: 'unhealthy', checkedVia: 'local', reason: 'signing_key_missing' };
  const status = rollupStatus(components);
  return { httpStatus: status === 'unhealthy' ? 503 : 200, body: { status, uptime: Math.floor(process.uptime()), components } };
}

type Listener = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * The provider with each request bound as the ambient request for its client metadata fetch hook, as the interaction
 * routes are: the hook charges the per-IP fetch budget only when a client id is about to be fetched, so a request that
 * fetches nothing, a known client's refresh among them, never counts. The provider answers on the raw response and
 * reads the request body itself.
 */
function withAmbientRequest(handle: (req: IncomingMessage, res: ServerResponse) => unknown): Listener {
  const app = new Hono<Env>();
  app.onError(appErrorHandler);
  app.use((ctx, next) => runWithLogContext(ctx, next));
  app.all('*', async (c) => {
    await handle(c.env.incoming, c.env.outgoing);
    return RESPONSE_ALREADY_SENT;
  });
  const listener = getRequestListener(app.fetch, { autoCleanupIncoming: false });
  return (req, res) => void listener(req, res);
}

/**
 * One Node request listener for the authorization server process: the provider (a plain Node handler, mounted with
 * the prefix stripped), the interaction routes the app renders itself, the LTI platform's routes and the health endpoint.
 */
export function createOauthListener(provider: Provider): Listener {
  const oidc = withAmbientRequest(provider.callback());
  const interactions = getRequestListener(createInteractionsApp(provider).fetch);
  const lti = getRequestListener(createLtiIssuerApp(provider).fetch);
  const health = getRequestListener(createHealthApp({ version: env.RELEASE_SHA, full: probeHealth }).fetch);

  return (req, res) => {
    const url = req.url ?? '/';
    if (url === '/health' || url.startsWith('/health?') || url === `${oauthMount}/health` || url.startsWith(`${oauthMount}/health?`)) {
      req.url = url.replace(oauthMount, '');
      health(req, res);
      return;
    }
    if (url.startsWith(`${oauthMount}/interaction/`)) {
      interactions(req, res);
      return;
    }
    if (url.startsWith(`${oauthMount}/lti/`)) {
      lti(req, res);
      return;
    }
    if (url === oauthMount || url.startsWith(`${oauthMount}/`) || url.startsWith(`${oauthMount}?`)) {
      // The provider expects paths relative to the mount and rebuilds absolute URLs (resume, redirects) from
      // `originalUrl`, the Express convention it reads for the mount path.
      Object.assign(req, { originalUrl: url });
      req.url = url.slice(oauthMount.length) || '/';
      oidc(req, res);
      return;
    }
    res.statusCode = 404;
    res.end();
  };
}
