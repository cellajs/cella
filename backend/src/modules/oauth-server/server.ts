// review:unreviewed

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
import { gradeDatabase, type HealthComponent, rollupStatus } from '#/lib/health-grades';
import { setRequestId } from '#/middlewares/request-id';
import { createLtiIssuerApp } from '#/modules/lti-platform/issuer-routes';
import { createInteractionsApp } from '#/modules/oauth-server/interactions';
import { currentSigningKeyId } from '#/modules/oauth-server/keystore';
import { runWithLogContext } from '#/utils/logger';

const oauthMount = servicePaths.oauth;

/** The `?depth=full` diagnostics: 503 unless the store answers and a signing key exists. */
async function probeHealth(): Promise<FullHealth> {
  const components: Record<string, HealthComponent> = {};
  const startedAt = Date.now();
  let hasSigningKey = false;
  try {
    await baseDb.execute(sql`select 1`);
    components.database = gradeDatabase(true, Date.now() - startedAt);
    hasSigningKey = (await currentSigningKeyId()) !== undefined;
  } catch {
    // A failed store or key query shows as an unhealthy component below.
    components.database ??= gradeDatabase(false, null);
  }
  components.signingKey = hasSigningKey
    ? { status: 'healthy', checkedVia: 'local' }
    : { status: 'unhealthy', checkedVia: 'local', reason: 'signing_key_missing' };
  const status = rollupStatus(components);
  return { httpStatus: status === 'unhealthy' ? 503 : 200, body: { status, uptime: Math.floor(process.uptime()), components } };
}

type Listener = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Binds each request for the metadata fetch hook, which charges the fetch budget only when a client id is fetched.
 * The provider reads the body and answers on the raw response.
 */
function withAmbientRequest(handle: (req: IncomingMessage, res: ServerResponse) => unknown): Listener {
  const app = new Hono<Env>();
  app.onError(appErrorHandler);
  app.use(setRequestId);
  app.use((ctx, next) => runWithLogContext(ctx, next));
  app.all('*', async (c) => {
    await handle(c.env.incoming, c.env.outgoing);
    return RESPONSE_ALREADY_SENT;
  });
  const listener = getRequestListener(app.fetch, { autoCleanupIncoming: false });
  return (req, res) => void listener(req, res);
}

/** One Node request listener for the whole OAuth service. */
export function createOauthListener(provider: Provider): Listener {
  const oidc = withAmbientRequest(provider.callback());
  const interactions = getRequestListener(createInteractionsApp(provider).fetch);
  const lti = getRequestListener(createLtiIssuerApp(provider).fetch);
  const health = getRequestListener(createHealthApp({ version: env.RELEASE_SHA, full: probeHealth }).fetch);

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
