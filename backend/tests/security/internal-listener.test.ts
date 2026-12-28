// review:unreviewed

import { once } from 'node:events';
import { request } from 'node:http';
import { connect } from 'node:net';
import type { ServerType } from '@hono/node-server';
import { appConfig } from 'shared';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { env, serviceSecret } from '#/env';
import { overrideConfig } from '../fixtures';
import { expectRejection } from '../helpers';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, createTestTenant, type TestTenant } from './helpers';
import { paragraph, seedAttachment } from './yjs-helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

type Headers = Record<string, string>;

const portOf = (server: ServerType) => {
  const address = server.address();
  return typeof address === 'object' && address ? address.port : 0;
};

/** Sends an upgrade with the request target unchanged: a URL-based client normalizes dot segments. */
function upgradeStatus(port: number, target: string, headers: Headers): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let response = '';
    socket.setTimeout(3000, () => socket.destroy(new Error('upgrade timeout')));
    socket.on('error', reject);
    socket.on('data', (chunk) => {
      response += chunk.toString('latin1');
      if (!response.includes('\r\n')) return;
      socket.destroy();
      resolve(Number(response.split('\r\n')[0].split(' ')[1]));
    });
    const lines = [
      `GET ${target} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version: 13',
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    ];
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  });
}

/** A JSON POST with the request target unchanged; `body` is undefined when the response is not JSON. */
function post(port: number, target: string, body: unknown, headers: Headers): Promise<{ status: number; body?: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, method: 'POST', path: target, headers: { 'content-type': 'application/json', ...headers } },
      (res) => {
        let text = '';
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

/** Emits an upgrade from a peer address no test socket can have; the handler writes its rejection synchronously. */
function emittedUpgradeStatus(server: ServerType, remoteAddress: string, headers: Headers): number {
  let statusLine = '';
  const socket = {
    write: (data: string) => {
      statusLine = data;
    },
    destroy: () => {},
  };
  server.emit('upgrade', { url: '/internal/cdc', headers, socket: { remoteAddress } }, socket, Buffer.alloc(0));
  return Number(statusLine.split(' ')[1]);
}

/** The CDC socket and the materialize route serve only on the internal listener, to private peers with their secret. */
describe.skipIf(appConfig.services.yjs.enabled === false)('Internal listener', async () => {
  const { apiApp } = await import('#/routes');
  const { internalEndpoints, isCdcUpgradePath, servePublic, serveInternal } = await import('#/lib/listeners');
  const original = paragraph('original');
  let owner: TestTenant;
  let attachment: Awaited<ReturnType<typeof seedAttachment>>;
  let publicServer: ServerType;
  let internal: ReturnType<typeof serveInternal>;
  let publicPort: number;
  let internalPort: number;

  const materializeBody = (text: string) => ({
    entityType: 'attachment',
    entityId: attachment.id,
    organizationId: owner.organization.id,
    editors: [owner.user.id],
    editedAt: new Date().toISOString(),
    description: paragraph(text),
  });

  beforeAll(async () => {
    vi.unstubAllGlobals();
    owner = await createTestTenant('internal-listener');
    attachment = await seedAttachment(owner, { description: original });
    publicServer = servePublic({ fetch: apiApp.fetch, port: 0, hostname: '127.0.0.1' });
    internal = serveInternal({ port: 0, hostname: '127.0.0.1' });
    await Promise.all([once(publicServer, 'listening'), once(internal.server, 'listening')]);
    publicPort = portOf(publicServer);
    internalPort = portOf(internal.server);
  });

  afterAll(async () => {
    internal.close();
    publicServer.close();
    await attachment.remove();
    await clearSecurityTestData();
  });

  it('must not reach the CDC socket via the public listener, under any path encoding', async () => {
    const secret = { 'x-cdc-secret': serviceSecret('CDC_SECRET') };
    for (const target of ['/internal/cdc', '/api/../internal/cdc', '/api/internal/cdc']) {
      expect(await upgradeStatus(publicPort, target, secret), target).toBe(404);
    }
    // The HTTP server rejects an encoded dot segment before the app reads the path.
    expect(await upgradeStatus(publicPort, '/api/%2e%2e/internal/cdc', secret)).toBe(400);
  });

  it('must not write a document via the public listener, under any path', async () => {
    const headers = { 'x-yjs-relay-secret': serviceSecret('YJS_RELAY_SECRET'), Origin: appConfig.frontendUrl };
    for (const target of ['/internal/yjs/materialize', '/api/internal/yjs/materialize', '/yjs/materialize', '/api/yjs/materialize']) {
      const result = await post(publicPort, target, materializeBody('via the public listener'), headers);
      await expectRejection(result, 404, 'route_not_found', target);
    }
    const encoded = await post(publicPort, '/api/%2e%2e/internal/yjs/materialize', materializeBody('via the public listener'), headers);
    expect(encoded.status).toBe(400);
    expect((await attachment.read())?.description).toBe(original);
  });

  it('matches the CDC upgrade path on the raw request target exactly, query aside', () => {
    expect(isCdcUpgradePath('/internal/cdc')).toBe(true);
    expect(isCdcUpgradePath('/internal/cdc?attempt=2')).toBe(true);
    for (const target of [
      '/api/%2e%2e/internal/cdc',
      '/api/%2E%2E/internal/cdc',
      '/api/../internal/cdc',
      '/internal/./cdc',
      '/internal/cdc/',
      '/INTERNAL/CDC',
      'http://backend/internal/cdc',
      '',
      undefined,
    ]) {
      expect(isCdcUpgradePath(target), String(target)).toBe(false);
    }
  });

  it('must not reach the CDC socket on the internal listener via a dot-segment path', async () => {
    const secret = { 'x-cdc-secret': serviceSecret('CDC_SECRET') };
    for (const target of ['/api/%2e%2e/internal/cdc', '/api/../internal/cdc', '/internal/./cdc']) {
      expect(await upgradeStatus(internalPort, target, secret), target).toBe(404);
    }
  });

  it('must not accept the CDC socket via an empty secret in a process that holds none', async () => {
    onTestFinished(overrideConfig(env, { CDC_SECRET: '' }));
    expect(await upgradeStatus(internalPort, '/internal/cdc', { 'x-cdc-secret': '' })).toBe(401);
    expect(await upgradeStatus(internalPort, '/internal/cdc', {})).toBe(401);
  });

  it('must not accept the CDC socket on the internal listener without its own secret', async () => {
    const attempts: Headers[] = [{}, { 'x-cdc-secret': `${serviceSecret('CDC_SECRET')}x` }, { 'x-cdc-secret': serviceSecret('YJS_RELAY_SECRET') }];
    for (const headers of attempts) {
      expect(await upgradeStatus(internalPort, '/internal/cdc', headers), JSON.stringify(headers)).toBe(401);
    }
  });

  it('must not write a document on the internal listener without the relay secret', async () => {
    const attempts: Headers[] = [
      {},
      { 'x-yjs-relay-secret': `${serviceSecret('YJS_RELAY_SECRET')}x` },
      { 'x-yjs-relay-secret': serviceSecret('CDC_SECRET') },
    ];
    for (const headers of attempts) {
      const { status } = await post(internalPort, '/internal/yjs/materialize', materializeBody('forged'), headers);
      expect(status, JSON.stringify(headers)).toBe(401);
    }
    expect((await attachment.read())?.description).toBe(original);
  });

  it('must not serve a peer outside the private network on any route of the internal listener, secret or not', async () => {
    // The listener reads the peer address from the socket alone; a test cannot connect from a public address.
    const publicPeer = { incoming: { socket: { remoteAddress: '1.1.1.1' } } } as never;
    const materialize = await internalEndpoints.request(
      '/internal/yjs/materialize',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-yjs-relay-secret': serviceSecret('YJS_RELAY_SECRET') },
        body: JSON.stringify(materializeBody('from a public address')),
      },
      publicPeer,
    );
    expect(materialize.status).toBe(403);
    expect((await internalEndpoints.request('/health', {}, publicPeer)).status).toBe(403);
    const upgrade = emittedUpgradeStatus(internal.server, '1.1.1.1', { 'x-cdc-secret': serviceSecret('CDC_SECRET') });
    expect(upgrade).toBe(403);
    // The peer is rejected before its secret is read: a public peer cannot tell a wrong secret from a right one.
    const withoutSecret = await internalEndpoints.request('/internal/yjs/materialize', { method: 'POST' }, publicPeer);
    expect(withoutSecret.status).toBe(403);
    expect(emittedUpgradeStatus(internal.server, '1.1.1.1', {})).toBe(403);
    // A 6to4 or NAT64 source can be an outside peer, even when the IPv4 address it embeds is private.
    for (const remoteAddress of ['2002:a00:1::1', '64:ff9b::a00:1']) {
      // Minimal stub of node-server's IncomingMessage socket for remoteAddress inspection.
      const peer = { incoming: { socket: { remoteAddress } } } as never;
      expect((await internalEndpoints.request('/health', {}, peer)).status, remoteAddress).toBe(403);
    }
    expect((await attachment.read())?.description).toBe(original);
  });

  it('responds on the health path to a loopback peer, the private side of the rejections above', async () => {
    // A co-hosted service reaches the internal listener from loopback; the pool's check probes the public port.
    const response = await fetch(`http://127.0.0.1:${internalPort}/health`);
    expect(response.status).toBe(204);
  });

  it('accepts the CDC worker and the relay on the internal listener with their own secrets (positive control)', async () => {
    expect(await upgradeStatus(internalPort, '/internal/cdc', { 'x-cdc-secret': serviceSecret('CDC_SECRET') })).toBe(101);

    const { status } = await post(internalPort, '/internal/yjs/materialize', materializeBody('written by the relay'), {
      'x-yjs-relay-secret': serviceSecret('YJS_RELAY_SECRET'),
    });
    expect(status).toBe(204);
    expect((await attachment.read())?.description).toContain('written by the relay');
  });
});
