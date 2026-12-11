// review status:unreviewed

import '#/lib/tracing';
import { createServer, type Server } from 'node:http';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { baseLog } from '#/lib/pino';

let server: Server | undefined;
let keyCheckTimer: NodeJS.Timeout | undefined;

const keyCheckMs = 60 * 60 * 1000;

/** Starts the OAuth service; the reverse proxy on the same public origin routes `/oauth/*` to it. */
export async function startOauthService(): Promise<void> {
  const { port } = appConfig.services.oauth;
  // Loaded here so an app with the service off never loads oidc-provider, which warns about the Node version on import.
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

  server.listen(port, listenHost(), () => baseLog.info(`OAuth service listening on port ${port} for ${appConfig.oauthUrl}`));
}

/** Stops the key check and closes the OAuth service's listener. */
export function stopOauthService(): void {
  clearInterval(keyCheckTimer);
  server?.close();
}
