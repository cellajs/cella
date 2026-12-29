// review:unreviewed

import '#/lib/tracing';
import { createServer, type Server } from 'node:http';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { closeServer } from 'shared/service/service-lifecycle';
import { baseLog } from '#/lib/pino';

let server: Server | undefined;
let keyCheckTimer: NodeJS.Timeout | undefined;

const keyCheckMs = 60 * 60 * 1000;

/** Starts the OAuth service; the reverse proxy on the same public origin routes `/oauth/*` to it. */
export async function startOauthService(): Promise<void> {
  const { port } = appConfig.services.oauth;
  // Dynamic import avoids loading oidc-provider (and its Node version warning) when the OAuth service is off.
  const [{ currentSigningKeyId, issueMissingSigningKeys, rotateSigningKeys }, { createProvider }, { createOauthListener }] = await Promise.all([
    import('#/modules/oauth-server/keystore'),
    import('#/modules/oauth-server/provider'),
    import('#/modules/oauth-server/oauth-listener'),
  ]);
  await issueMissingSigningKeys();
  await rotateSigningKeys();
  // Snapshot `kid` before provider creation; a mid-init rotation triggers one extra rebuild and never misses a key.
  let signerKid = await currentSigningKeyId();
  let listener = createOauthListener(await createProvider());
  // Dispatch via mutable `listener`; in-flight requests finish on the previous provider after a swap.
  server = createServer((req, res) => listener(req, res));

  keyCheckTimer = setInterval(async () => {
    try {
      // Replaces a signing key whose row was deleted after a leak.
      await issueMissingSigningKeys();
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
export function stopOauthService(): Promise<void> {
  clearInterval(keyCheckTimer);
  return closeServer(server);
}
