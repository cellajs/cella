// review:unreviewed

import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createGunzip } from 'node:zlib';
import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import { maxLength } from '#/db/utils/constraints';
import { isPublicDestination } from '#/utils/ip-subnet';

/** Default response cap (256 KB); platform config and registration responses are a few kilobytes. */
const defaultMaxBytes = 256 * 1024;

/** From the request until the last byte of the body, across every redirect. */
const defaultTimeoutMs = 10_000;

/** Until the socket to the vetted address is open. */
const connectTimeoutMs = 5_000;

/** One resolved address of a host. */
export interface ResolvedAddress {
  address: string;
  /** 4 or 6. */
  family: number;
}

/** Every address a host name resolves to. */
export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;

/** One request to a vetted address, handed to the transport once the host passed the checks. */
interface GuardedRequest {
  url: URL;
  /** The addresses to connect to, every one vetted, tried in turn until one connects: the host is never resolved again. */
  targets: ResolvedAddress[];
  method: 'GET' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}

/** Sends one request and returns the raw response without following redirects or reading the body. */
export type GuardedTransport = (request: GuardedRequest) => Promise<Response>;

export interface GuardedFetchInit {
  method?: 'GET' | 'POST' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** Largest body in bytes, counted after decompression: past it the request fails `too_large`. Defaults to 256 KB. */
  maxBytes?: number;
  /** An ASCII marker, any case: reading stops at the chunk holding it, and past `maxBytes` the bytes read are kept. */
  readUntil?: string;
  /** From the request until the last byte of the body, across redirects. Defaults to 10 seconds. */
  timeoutMs?: number;
  /**
   * Maximum redirects to follow (default 0), each to a vetted address; exceeding it rejects with `redirect`.
   * Every hop resends method, headers, and body: callers sending secrets must follow none.
   */
  maxRedirects?: number;
  resolve?: HostResolver;
  transport?: GuardedTransport;
}

/** Tests point `resolve` and `transport` at a fake host. */
export type GuardedFetchOverrides = Pick<GuardedFetchInit, 'resolve' | 'transport'>;

export interface GuardedResponse {
  /** Responding URL: the requested URL or final redirect target. */
  url: string;
  status: number;
  headers: Headers;
  body: Buffer;
  /** The body read as UTF-8. */
  readonly text: string;
}

// Two apps on one machine talk over plain HTTP on localhost while developing and in tests.
const allowsLocalHosts = () => appConfig.mode === 'development' || appConfig.mode === 'test';

const isLoopback = (address: string) => address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

const requestRejected = (reason: string) => new AppError(400, 'outbound_request_rejected', 'warn', { meta: { reason } });
const failed = (reason: string) => new AppError(400, 'outbound_request_failed', 'warn', { meta: { reason } });

const systemResolver: HostResolver = (hostname) => lookup(hostname, { all: true, verbatim: true });

/** Resolves socket lookups to the vetted addresses: all entries for `all`, first entry otherwise. */
const pinnedLookup =
  (targets: ResolvedAddress[]): LookupFunction =>
  (_hostname, options, callback) => {
    if (options.all) callback(null, targets);
    else callback(null, targets[0].address, targets[0].family);
  };

const nodeTransport: GuardedTransport = ({ url, targets, method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    // Happy Eyeballs asks the lookup for every address and tries them in turn, whatever the process default.
    const options = { method, headers: { ...headers, 'accept-encoding': 'gzip' }, signal, lookup: pinnedLookup(targets), autoSelectFamily: true };
    const request = client.request(url, options, (response) => {
      const status = response.statusCode ?? 502;
      const inflates = response.headers['content-encoding'] === 'gzip';
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value === undefined || (inflates && (name === 'content-encoding' || name === 'content-length'))) continue;
        responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const source = inflates ? response.pipe(createGunzip()) : response;
      if (inflates) response.on('error', (err) => source.destroy(err));
      // Read as it arrives; cancelling the stream at the size cap closes the connection.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          source.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
          source.on('end', () => controller.close());
          source.on('error', (err) => controller.error(err));
        },
        cancel: () => {
          source.destroy();
          response.destroy();
        },
      });
      const hasBody = ![204, 205, 304].includes(status);
      resolve(new Response(hasBody ? body : null, { status, headers: responseHeaders }));
    });
    request.on('socket', (socket) => {
      if (!socket.connecting) return;
      const connectTimer = setTimeout(() => request.destroy(failed('timeout')), connectTimeoutMs);
      socket.once('connect', () => clearTimeout(connectTimer)).once('close', () => clearTimeout(connectTimer));
    });
    request.on('error', reject);
    request.end(body);
  });

/**
 * Fetches an untrusted URL using only the vetted addresses (preventing DNS rebinding).
 * @throws AppError 400 `outbound_request_rejected` on rejected scheme/address/redirect, `outbound_request_failed` on DNS, timeout, or size failure.
 * @throws Reason of `init.signal` when aborted.
 */
export async function guardedFetch(url: string, init: GuardedFetchInit = {}): Promise<GuardedResponse> {
  const { method = 'GET', headers = {}, body, maxBytes = defaultMaxBytes, maxRedirects = 0, readUntil } = init;
  const { resolve = systemResolver, transport = nodeTransport } = init;

  const timeout = AbortSignal.timeout(init.timeoutMs ?? defaultTimeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    let next = url;
    for (let redirects = 0; ; redirects++) {
      const { parsed, targets } = await requirePublicHost(next, resolve);
      const response = await transport({ url: parsed, targets, method, headers, body, signal });
      if (response.status < 300 || response.status >= 400) {
        const bytes = await readCapped(response, maxBytes, readUntil);
        return {
          url: parsed.href,
          status: response.status,
          headers: response.headers,
          body: bytes,
          get text() {
            return bytes.toString('utf8');
          },
        };
      }
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (redirects >= maxRedirects || !location) throw requestRejected('redirect');
      next = new URL(location, parsed).href;
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    init.signal?.throwIfAborted();
    throw failed(timeout.aborted ? 'timeout' : 'network');
  }
}

/**
 * Validates URL scheme and verifies every resolved address is public before sending a request.
 * @returns Parsed URL and non-empty list of vetted target addresses.
 * @throws AppError 400 `outbound_request_rejected` on rejected scheme/address, `outbound_request_failed` on DNS failure.
 */
export async function requirePublicHost(url: string, resolve: HostResolver = systemResolver) {
  if (!isFetchableUrl(url)) throw requestRejected('scheme');
  const parsed = new URL(url);

  const addresses = await addressesOf(parsed, resolve);
  const allowed = (address: string) => isPublicDestination(address) || (allowsLocalHosts() && isLoopback(address));
  if (!addresses.length || !addresses.every(({ address }) => allowed(address))) throw requestRejected('address');
  return { parsed, targets: addresses };
}

async function addressesOf(url: URL, resolve: HostResolver): Promise<ResolvedAddress[]> {
  const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];
  return resolve(hostname).catch(() => {
    throw failed('unresolved');
  });
}

/**
 * Reads the body up to the cap; past it, or at `readUntil`, the stream is cancelled, which closes the connection.
 * @throws AppError 400 `outbound_request_failed` past `maxBytes`, unless `readUntil` is given.
 */
export async function readCapped(response: Response, maxBytes: number, readUntil?: string): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  const marker = readUntil?.toLowerCase();
  // The last bytes of the previous chunk: a marker may span two chunks.
  let tail = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      if (!marker) throw failed('too_large');
      chunks.push(value.subarray(0, value.byteLength - (size - maxBytes)));
      break;
    }
    chunks.push(value);
    if (!marker) continue;
    const window = tail + Buffer.from(value).toString('latin1').toLowerCase();
    if (window.includes(marker)) {
      await reader.cancel();
      break;
    }
    tail = window.slice(-marker.length);
  }
  return Buffer.concat(chunks);
}

/** Whether the backend may fetch a URL by its scheme: HTTPS, or plain HTTP in development and test. */
export function isFetchableUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, username, password } = new URL(url);
  if (username || password) return false;
  return protocol === 'https:' || (protocol === 'http:' && allowsLocalHosts());
}

/** A URL another party gives that the backend may fetch. */
export const fetchableUrlSchema = z.string().max(maxLength.url).refine(isFetchableUrl);
