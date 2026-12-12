// review status:unreviewed

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { appConfig, type ConfigMode } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type GuardedTransport, guardedFetch, type HostResolver, type ResolvedAddress } from '#/lib/guarded-fetch';

const testMode = appConfig.mode;
afterEach(() => Reflect.set(appConfig, 'mode', testMode));

const ipv4 = (address: string): ResolvedAddress => ({ address, family: 4 });
const ipv6 = (address: string): ResolvedAddress => ({ address, family: 6 });
const publicAddress = ipv4('1.1.1.1');

interface Case {
  name: string;
  url?: string;
  addresses?: ResolvedAddress[];
  answer?: () => Response;
  mode?: ConfigMode;
  refusal: 'outbound_request_refused' | 'outbound_request_failed';
}

// An attacker who supplies the address aims the backend at the network it runs in: every row must be refused.
const cases: Case[] = [
  { name: 'a private IPv4 address', addresses: [ipv4('10.0.0.5')], refusal: 'outbound_request_refused' },
  { name: 'loopback outside development', addresses: [ipv4('127.0.0.1')], mode: 'production', refusal: 'outbound_request_refused' },
  { name: 'the link-local metadata address', addresses: [ipv4('169.254.169.254')], refusal: 'outbound_request_refused' },
  { name: 'a unique-local IPv6 address', addresses: [ipv6('fd12:3456::1')], refusal: 'outbound_request_refused' },
  { name: 'an IPv4-mapped private address', addresses: [ipv6('::ffff:192.168.1.1')], refusal: 'outbound_request_refused' },
  { name: 'an IPv4-mapped address in hex', addresses: [ipv6('::ffff:a9fe:a9fe')], refusal: 'outbound_request_refused' },
  { name: 'a private address literal', url: 'https://[fd00::1]/configuration', refusal: 'outbound_request_refused' },
  { name: 'a host with one public and one private address', addresses: [publicAddress, ipv4('10.0.0.5')], refusal: 'outbound_request_refused' },
  {
    name: 'a redirect',
    answer: () => new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } }),
    refusal: 'outbound_request_refused',
  },
  {
    name: 'an oversized body behind a small Content-Length',
    answer: () => new Response('x'.repeat(300 * 1024), { headers: { 'Content-Length': '10' } }),
    refusal: 'outbound_request_failed',
  },
  {
    name: 'plain HTTP outside development',
    url: 'http://platform.example.edu/configuration',
    mode: 'production',
    refusal: 'outbound_request_refused',
  },
];

describe('guardedFetch', () => {
  it.each(cases)(
    'refuses $name',
    async ({ url = 'https://platform.example.edu/configuration', addresses = [publicAddress], answer, mode, refusal }) => {
      if (mode) Reflect.set(appConfig, 'mode', mode);
      const transport = vi.fn<GuardedTransport>(async () => (answer ? answer() : new Response('{}')));

      await expect(guardedFetch(url, { resolve: async () => addresses, transport })).rejects.toMatchObject({ type: refusal });
      // A refused address is never connected to.
      if (!answer) expect(transport).not.toHaveBeenCalled();
    },
  );

  it('connects to the vetted addresses, without resolving the host again', async () => {
    const transport = vi.fn<GuardedTransport>(async () => new Response('{"ok":true}'));

    const response = await guardedFetch('https://platform.example.edu/configuration', { resolve: async () => [publicAddress], transport });

    expect(response.text).toBe('{"ok":true}');
    expect(transport.mock.calls[0][0]).toMatchObject({ targets: [publicAddress], url: new URL('https://platform.example.edu/configuration') });
  });
});

describe('guardedFetch redirects', () => {
  const redirectTo = (location: string) => new Response(null, { status: 302, headers: { Location: location } });
  const resolveHost = async (hostname: string) => [hostname === 'internal.example.edu' ? ipv4('10.0.0.5') : publicAddress];

  it('refuses a redirect into a private address without connecting to it', async () => {
    const transport = vi.fn<GuardedTransport>(async () => redirectTo('https://internal.example.edu/'));

    const fetching = guardedFetch('https://platform.example.edu/', { maxRedirects: 5, resolve: resolveHost, transport });

    await expect(fetching).rejects.toMatchObject({ type: 'outbound_request_refused', meta: { reason: 'address' } });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('refuses the redirect past its limit', async () => {
    const transport = vi.fn<GuardedTransport>(async ({ url }) => redirectTo(`${url.href}x`));

    const fetching = guardedFetch('https://platform.example.edu/', { maxRedirects: 5, resolve: resolveHost, transport });

    await expect(fetching).rejects.toMatchObject({ type: 'outbound_request_refused', meta: { reason: 'redirect' } });
    expect(transport).toHaveBeenCalledTimes(6);
  });

  it('refuses a redirect from HTTPS to plain HTTP outside development', async () => {
    Reflect.set(appConfig, 'mode', 'production');
    const transport = vi.fn<GuardedTransport>(async () => redirectTo('http://platform.example.edu/'));

    const fetching = guardedFetch('https://platform.example.edu/', { maxRedirects: 5, resolve: resolveHost, transport });

    await expect(fetching).rejects.toMatchObject({ type: 'outbound_request_refused', meta: { reason: 'scheme' } });
  });
});

// Over real sockets on loopback, which test mode allows: what a fake transport cannot show.
describe('guardedFetch over sockets', () => {
  let server: Server;
  let origin: string;
  const loopback = ipv4('127.0.0.1');

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/gzip') {
        response.writeHead(200, { 'Content-Encoding': 'gzip' }).end(gzipSync(Buffer.alloc(4 * 1024 * 1024)));
      } else if (request.url === '/stall') {
        response.writeHead(200).write('<html>');
      } else {
        response.end('fixture');
      }
    });
    server.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    origin = `http://fixture.example.edu:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('connects to the address it vetted when the host answers a private one next', async () => {
    const resolve = vi
      .fn<HostResolver>()
      .mockResolvedValueOnce([loopback])
      .mockResolvedValue([ipv4('10.0.0.5')]);

    const response = await guardedFetch(`${origin}/`, { resolve });

    expect(response.text).toBe('fixture');
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('refuses a gzip body that inflates past the cap', async () => {
    const fetching = guardedFetch(`${origin}/gzip`, { resolve: async () => [loopback] });

    await expect(fetching).rejects.toMatchObject({ type: 'outbound_request_failed', meta: { reason: 'too_large' } });
  });

  it('ends a body that stalls at its deadline', async () => {
    const fetching = guardedFetch(`${origin}/stall`, { resolve: async () => [loopback], timeoutMs: 300 });

    await expect(fetching).rejects.toMatchObject({ type: 'outbound_request_failed', meta: { reason: 'timeout' } });
  });

  it('tries the next vetted address when the first refuses the connection', async () => {
    // Nothing listens on ::1 at the fixture's port, where `localhost` on macOS resolves first.
    const response = await guardedFetch(`${origin}/`, { resolve: async () => [ipv6('::1'), loopback] });

    expect(response.text).toBe('fixture');
  });
});
