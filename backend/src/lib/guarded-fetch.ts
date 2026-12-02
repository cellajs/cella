import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createGunzip } from 'node:zlib';
import { appConfig } from 'shared';
import { AppError } from '#/core/error';
import { isPublicDestination } from '#/utils/ip-subnet';

/** A platform's configuration or registration answer is a few kilobytes. */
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

/** One request to a vetted address: what {@link guardedFetch} hands its transport once the host passed. */
export interface GuardedRequest {
  url: URL;
  /** The address to connect to: the host is never resolved again. */
  target: ResolvedAddress;
  method: 'GET' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}

/** Sends one request and answers as it arrives: no redirect followed, the body unread. */
export type GuardedTransport = (request: GuardedRequest) => Promise<Response>;

export interface GuardedFetchInit {
  method?: 'GET' | 'POST' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  /** Ends the request before its own time limit does. */
  signal?: AbortSignal;
  /** The largest body read, counted after decompression: past it the request fails `too_large`. Defaults to 256 KB. */
  maxBytes?: number;
  /** From the request until the last byte of the body, across redirects. Defaults to 10 seconds. */
  timeoutMs?: number;
  /**
   * Redirects followed, each to an address vetted as the first one was; past them the request is refused `redirect`.
   * Defaults to none. Every hop gets the same method, headers and body: a caller that sends a secret follows none.
   */
  maxRedirects?: number;
  /** Tests answer from a fake host; production resolves through the system resolver. */
  resolve?: HostResolver;
  /** Tests answer from a fake host; production connects through `node:https`, or `node:http` where allowed. */
  transport?: GuardedTransport;
}

export interface GuardedResponse {
  /** The URL that answered: the one requested, or the last redirect's target. */
  url: string;
  status: number;
  headers: Headers;
  body: Buffer;
  /** The body read as UTF-8. */
  readonly text: string;
}

/** A response's text as JSON; undefined for one that does not parse. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// Two apps on one machine talk over plain HTTP on localhost while developing and in tests.
const allowsLocalHosts = () => appConfig.mode === 'development' || appConfig.mode === 'test';

const isLoopback = (address: string) => address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

const refused = (reason: string) => new AppError(400, 'outbound_request_refused', 'warn', { meta: { reason } });
const failed = (reason: string) => new AppError(400, 'outbound_request_failed', 'warn', { meta: { reason } });

/** Whether the backend may fetch a URL by its scheme: HTTPS, or plain HTTP in development and test. */
export const isFetchableUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, username, password } = new URL(url);
  if (username || password) return false;
  return protocol === 'https:' || (protocol === 'http:' && allowsLocalHosts());
};

const systemResolver: HostResolver = (hostname) => lookup(hostname, { all: true, verbatim: true });

/** Hands the socket the vetted address whichever form of answer it asks for. */
const pinnedLookup =
  ({ address, family }: ResolvedAddress): LookupFunction =>
  (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };

const nodeTransport: GuardedTransport = ({ url, target, method, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const options = { method, headers: { ...headers, 'accept-encoding': 'gzip' }, signal, lookup: pinnedLookup(target) };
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

/** The addresses of a URL's host: the literal itself, or what the resolver answers. */
const addressesOf = async (url: URL, resolve: HostResolver): Promise<ResolvedAddress[]> => {
  const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];
  return resolve(hostname).catch(() => {
    throw failed('unresolved');
  });
};

/**
 * Reads the body up to the cap; past it the stream is cancelled, which closes the connection.
 * @throws AppError 400 `outbound_request_failed` past `maxBytes`.
 */
export const readCapped = async (response: Response, maxBytes: number): Promise<Buffer> => {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw failed('too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
};

/**
 * The checks {@link guardedFetch} makes before it sends anything: a scheme it allows, and a host whose every address
 * is public. They ask nothing of the host itself.
 * @returns The parsed URL and the address a request connects to.
 * @throws AppError 400 `outbound_request_refused` for a scheme or an address it refuses, 400 `outbound_request_failed`
 *   for a host that does not resolve.
 */
export const vetAddress = async (url: string, resolve: HostResolver = systemResolver) => {
  if (!isFetchableUrl(url)) throw refused('scheme');
  const parsed = new URL(url);

  const addresses = await addressesOf(parsed, resolve);
  const allowed = (address: string) => isPublicDestination(address) || (allowsLocalHosts() && isLoopback(address));
  if (!addresses.length || !addresses.every(({ address }) => allowed(address))) throw refused('address');
  return { parsed, target: addresses[0] };
};

/**
 * Fetches a URL a tenant, a member or a third party supplied: the one way the backend reaches such an address. Only
 * HTTPS, and every address the host resolves to must be public (`vetAddress`). The connection goes to a vetted address
 * without resolving again: a host cannot answer the check with one address and the connection with another. A redirect
 * is followed only up to `maxRedirects`, each hop vetted again, and the answer is capped in size (gzip counted inflated)
 * and time. Development and test also allow plain HTTP and loopback.
 * @throws AppError 400 `outbound_request_refused` for a scheme, an address or a redirect it refuses, 400
 *   `outbound_request_failed` for a host that does not resolve, answer in time or within the size cap.
 * @throws the reason of `init.signal` once it aborts the request.
 */
export const guardedFetch = async (url: string, init: GuardedFetchInit = {}): Promise<GuardedResponse> => {
  const { method = 'GET', headers = {}, body, maxBytes = defaultMaxBytes, maxRedirects = 0 } = init;
  const { resolve = systemResolver, transport = nodeTransport } = init;

  const timeout = AbortSignal.timeout(init.timeoutMs ?? defaultTimeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    let next = url;
    for (let redirects = 0; ; redirects++) {
      const { parsed, target } = await vetAddress(next, resolve);
      const response = await transport({ url: parsed, target, method, headers, body, signal });
      if (response.status < 300 || response.status >= 400) {
        const bytes = await readCapped(response, maxBytes);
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
      if (redirects >= maxRedirects || !location) throw refused('redirect');
      next = new URL(location, parsed).href;
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    init.signal?.throwIfAborted();
    throw failed(timeout.aborted ? 'timeout' : 'network');
  }
};
