import { once } from 'node:events';
import { createServer } from 'node:http';
import { accessScopes } from 'shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { guardedFetch } from '#/lib/guarded-fetch';
import { resourceUri } from '#/modules/oauth-server/resources';
import { realGuardedFetch, startAuthorization, startTestOauthServer, type TestOauthServer } from '../oauth-helpers';

const REDIRECT_URI = 'http://localhost:9999/callback';

/** An error's cause chain, outermost first. */
const causes = (error: unknown): unknown[] => (error instanceof Error ? [error, ...causes(error.cause)] : []);

/** A plain http listener on 127.0.0.1, as an internal service runs, that answers every path with a valid metadata document. */
async function startInternalService() {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const document = {
      client_id: `https://${req.headers.host}${req.url}`,
      client_name: 'Internal service',
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(document));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Listener has no port');
  return {
    port: address.port,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * A client id the authorization server has not seen may be the URL of a metadata document it fetches, so a request can
 * make the server send a request of its own to an address the requester picks. The provider fetches through the
 * guarded fetch, which refuses a non-public address before any HTTP request leaves.
 */
describe('client metadata document fetch to an internal address', () => {
  let oauth: TestOauthServer;
  const refusals: unknown[] = [];

  beforeAll(async () => {
    oauth = await startTestOauthServer();
    oauth.provider.on('authorization.error', (_ctx, err) => refusals.push(err));
  });
  afterAll(async () => await oauth.close());

  const resource = resourceUri({ face: 'api', tenantId: 'tenant1' });
  const authorize = (clientId: string) =>
    startAuthorization(oauth.issuer, { clientId, redirectUri: REDIRECT_URI, scope: accessScopes.all[0], resource });

  it('must refuse a client_id metadata document on a private address', async () => {
    const { status } = await authorize('https://169.254.169.254/oauth/client.json');

    expect(status).toBe(400);
    expect(causes(refusals.at(-1)).at(-1)).toMatchObject({ type: 'outbound_request_refused', meta: { reason: 'address' } });
  });

  it('fetches a client_id metadata document on a public address', async () => {
    const service = await startInternalService();
    // No public host answers in a test: the client's host resolves to the listener, which speaks plain HTTP.
    vi.mocked(guardedFetch).mockImplementationOnce((url, init) =>
      realGuardedFetch(url.replace(/^https:/, 'http:'), { ...init, resolve: async () => [{ address: '127.0.0.1', family: 4 }] }),
    );
    try {
      const { status, uid } = await authorize(`https://public-client.example:${service.port}/public`);

      expect(status).toBe(303);
      expect(uid).toBeTruthy();
      expect(service.requests).toEqual(['/public']);
    } finally {
      await service.close();
    }
  });
});
