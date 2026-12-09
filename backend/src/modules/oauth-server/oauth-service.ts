import '#/lib/tracing';
import { createServer, type Server } from 'node:http';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { setupGracefulShutdown } from 'shared/service/service-lifecycle';
import { waitForBackend } from 'shared/service/wait-for-backend';
import { env } from '#/env';
import { baseLog } from '#/lib/pino';
import { otel } from '#/lib/tracing';

let server: Server | undefined;
let keyCheckTimer: NodeJS.Timeout | undefined;

const keyCheckMs = 60 * 60 * 1000;

/** Starts the authorization server; the reverse proxy on the same public origin routes `/oauth/*` to it. */
export async function startOauthService(options: { port?: number; inProcess?: boolean } = {}): Promise<void> {
  if (appConfig.services.oauth.enabled === false) {
    baseLog.info('OAuth server disabled by appConfig');
    return;
  }
  const port = options.port ?? appConfig.services.oauth.port;

  if (!options.inProcess) {
    otel.start();
    otel.verifyConnection();
    if (env.NODE_ENV === 'development') await waitForBackend();
  }

  // Loaded here so an app with the server off never loads oidc-provider, which warns about the Node version on import.
  const [{ currentSigningKeyId, mintMissingSigningKeys, rotateSigningKeys }, { createProvider }, { createOauthListener }] = await Promise.all([
    import('#/modules/oauth-server/keystore'),
    import('#/modules/oauth-server/provider'),
    import('#/modules/oauth-server/server'),
  ]);
  await mintMissingSigningKeys();
  await rotateSigningKeys();
  // Read before the provider loads its keys: a rotation in between costs one extra rebuild, never a missed one.
  let signerKid = await currentSigningKeyId();
  let listener = createOauthListener(await createProvider());
  // Each request runs on the listener of its arrival: a swap leaves requests in flight on the old provider.
  server = createServer((req, res) => listener(req, res));

  keyCheckTimer = setInterval(async () => {
    try {
      // Replaces a signing key whose row was deleted after a leak.
      await mintMissingSigningKeys();
      await rotateSigningKeys();
      const kid = await currentSigningKeyId();
      if (kid === signerKid) return;
      listener = createOauthListener(await createProvider());
      signerKid = kid;
      baseLog.info('OAuth provider rebuilt on a new signing key', { kid });
    } catch (err) {
      baseLog.error('OAuth signing key check failed', { err });
    }
  }, keyCheckMs);
  keyCheckTimer.unref();

  server.listen(port, listenHost(), () => baseLog.info(`OAuth server listening on port ${port} for ${appConfig.oauthUrl}`));

  if (!options.inProcess) {
    setupGracefulShutdown({
      name: 'oauth',
      cleanup: async () => {
        stopOauthService();
        await otel.shutdown();
      },
      flush: otel.forceFlush,
      log: (msg) => baseLog.info(msg),
    });
  }
}

/** Stops the key check and closes the authorization server's listener. */
export function stopOauthService(): void {
  clearInterval(keyCheckTimer);
  server?.close();
}
