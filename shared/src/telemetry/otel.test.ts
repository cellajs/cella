// review status:unreviewed

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectingExporter, failedLookup } from '../testing/telemetry.ts';
import { createOtelSDK } from './otel.ts';
import { resolveOtlpSink } from './otlp-sink.ts';

/** Every field of an exported span that could hold a string. */
const exportedText = (spans: ReadableSpan[]) =>
  JSON.stringify(spans.map((span) => ({ name: span.name, attributes: span.attributes, events: span.events, status: span.status })));

describe('createOtelSDK', () => {
  afterEach(() => {
    // Each SDK registers the global providers; clear them so the next test's SDK can register its own.
    trace.disable();
    context.disable();
    propagation.disable();
  });

  it('creates the trace pipeline when spanProcessors are provided without an export', () => {
    const mockProcessor = {
      onStart: vi.fn(),
      onEnd: vi.fn(),
      forceFlush: vi.fn().mockResolvedValue(undefined),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    const otel = createOtelSDK({ service: { name: 'test-service' }, spanProcessors: [mockProcessor] });

    expect(otel.tracerProvider).toBeDefined();
  });

  it('normalizes metric interval below exporter timeout', () => {
    vi.stubEnv('OTEL_METRIC_EXPORT_INTERVAL', '1');
    try {
      expect(() =>
        createOtelSDK({ service: { name: 'test-service', sink: resolveOtlpSink({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' }, '') } }),
      ).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('shutdown does not throw without a trace pipeline', async () => {
    const otel = createOtelSDK({ service: { name: 'test-service' } });
    await expect(otel.shutdown()).resolves.toBeUndefined();
  });

  it('verifyConnection says export is off when no sink is set', async () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const otel = createOtelSDK({ service: { name: 'test-svc' } });

    await otel.verifyConnection();

    expect(spy).toHaveBeenCalledWith(expect.stringContaining('telemetry export is off'));
    spy.mockRestore();
  });

  it('exports ended spans through the trace exporter', async () => {
    const exported: ReadableSpan[] = [];
    const otel = createOtelSDK({ service: { name: 'test-service' }, traceExporter: collectingExporter(exported) });
    otel.start();

    trace.getTracer('test').startSpan('work').end();
    await otel.shutdown();

    expect(exported.map((span) => span.name)).toEqual(['work']);
  });

  it.each(['variable', 'config'] as const)(
    'exports every signal to the endpoint the %s names, with the key of the headers variable',
    async (source) => {
      const requests: { path?: string; key?: string | string[] }[] = [];
      const server = createServer((req, res) => {
        requests.push({ path: req.url, key: req.headers['x-ingest-key'] });
        req.resume();
        res.setHeader('content-type', 'application/json').end('{}');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const endpoint = `http://127.0.0.1:${port}`;
      const headers = 'x-ingest-key=abc';
      vi.stubEnv('OTEL_EXPORTER_OTLP_HEADERS', headers);
      if (source === 'variable') vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', endpoint);
      const sink =
        source === 'variable'
          ? resolveOtlpSink({ OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, OTEL_EXPORTER_OTLP_HEADERS: headers }, '')
          : resolveOtlpSink({ OTEL_EXPORTER_OTLP_HEADERS: headers }, `${endpoint}/`);
      const otel = createOtelSDK({ service: { name: 'test-service', sink } });
      otel.start();

      try {
        trace.getTracer('test').startSpan('work').end();
        otel.meterProvider.getMeter('test').createCounter('work.done').add(1);
        await otel.verifyConnection();
        await otel.shutdown();
      } finally {
        server.close();
        vi.unstubAllEnvs();
      }

      for (const signal of ['traces', 'metrics', 'logs']) expect(requests).toContainEqual({ path: `/v1/${signal}`, key: 'abc' });
    },
  );

  it('reports the release as service.version, and leaves it off without one', async () => {
    const versionOf = async (version?: string) => {
      const exported: ReadableSpan[] = [];
      const otel = createOtelSDK({ service: { name: 'test-service', version }, traceExporter: collectingExporter(exported) });
      otel.start();
      trace.getTracer('test').startSpan('work').end();
      await otel.shutdown();
      trace.disable();
      return exported[0]?.resource.attributes['service.version'];
    };

    expect(await versionOf('abc1234')).toBe('abc1234');
    expect(await versionOf()).toBeUndefined();
  });

  it('must not export a token via a span name, attribute, event or status', async () => {
    const exported: ReadableSpan[] = [];
    const otel = createOtelSDK({ service: { name: 'test-service' }, traceExporter: collectingExporter(exported) });
    otel.start();

    const span = trace.getTracer('test').startSpan('GET /auth/invoke-token/magic/name_secret', {
      attributes: {
        'url.full': 'https://api.example.com/auth/invoke-token/magic/path_secret?page=2',
        'url.path': '/api/auth/invoke-token/invitation/path_secret_2',
        'url.query': 'token=query_secret&page=2',
        'http.target': '/auth/github/callback?code=code_secret&state=state_secret',
        'db.connection_string': 'postgresql://app:password_secret@10.0.0.5/db',
        'http.request.header.referer': ['https://app.example.com/x?access_token=header_secret'],
      },
    });
    span.addEvent('exception', { 'exception.message': 'fetch https://m.example/send?access_token=event_secret failed' });
    span.setStatus({ code: SpanStatusCode.ERROR, message: 'unsubscribe /me/unsubscribe?token=status_secret' });
    span.end();
    await otel.shutdown();

    expect(exported).toHaveLength(1);
    const text = exportedText(exported);
    for (const secret of [
      'name_secret',
      'path_secret',
      'query_secret',
      'code_secret',
      'state_secret',
      'password_secret',
      'header_secret',
      'event_secret',
      'status_secret',
    ]) {
      expect(text).not.toContain(secret);
    }
    // Positive control: routes and harmless parameters survive, so traces stay useful.
    const [redacted] = exported;
    expect(redacted?.name).toBe('GET /auth/invoke-token/magic/[REDACTED]');
    expect(redacted?.attributes['url.full']).toBe('https://api.example.com/auth/invoke-token/magic/[REDACTED]?page=2');
    expect(redacted?.attributes['url.query']).toBe('token=[REDACTED]&page=2');
  });

  it("must not export the client's IP address", async () => {
    const exported: ReadableSpan[] = [];
    const otel = createOtelSDK({ service: { name: 'test-service' }, traceExporter: collectingExporter(exported) });
    otel.start();

    // The attributes the HTTP instrumentation sets on a server span, plus the request id the API captures.
    trace
      .getTracer('test')
      .startSpan('GET /me', {
        kind: SpanKind.SERVER,
        attributes: {
          'client.address': '203.0.113.7',
          'network.peer.address': '198.51.100.2',
          'network.peer.port': 51234,
          'http.client_ip': '203.0.113.7',
          'http.request.method': 'GET',
          'http.response.header.x-request-id': ['request-id-1'],
        },
      })
      .end();
    await otel.shutdown();

    const text = exportedText(exported);
    expect(text).not.toContain('203.0.113.7');
    expect(text).not.toContain('198.51.100.2');
    expect(exported[0]?.attributes).not.toHaveProperty('network.peer.port');
    // Positive control: the request id and the rest of the span survive.
    expect(exported[0]?.attributes['http.response.header.x-request-id']).toEqual(['request-id-1']);
    expect(exported[0]?.attributes['http.request.method']).toBe('GET');
  });

  it('must not export the values of a failed query via an exception event or the status', async () => {
    const exported: ReadableSpan[] = [];
    const otel = createOtelSDK({ service: { name: 'test-service' }, traceExporter: collectingExporter(exported) });
    otel.start();

    const { secret, sql, error: failed } = failedLookup();
    // An error that took over the failed query's stack, as an AppError built from `originalError` does.
    const wrapper = Object.assign(new Error('Could not sign in'), { stack: failed.stack });
    const span = trace.getTracer('test').startSpan('POST /auth/sign-in');
    span.recordException(failed);
    span.recordException(wrapper);
    span.setStatus({ code: SpanStatusCode.ERROR, message: failed.message });
    span.end();
    await otel.shutdown();

    const text = exportedText(exported);
    expect(text).not.toContain(secret);
    expect(text).not.toContain(sql);
    // Positive control: both exceptions are recorded, by type, with their stack frames.
    const events = exported[0]?.events ?? [];
    expect(events.map((event) => event.attributes?.['exception.type'])).toEqual(['DrizzleQueryError', 'Error']);
    expect(events[0]?.attributes?.['exception.message']).toBe('Failed query: [REDACTED]');
    expect(events[0]?.attributes?.['exception.stacktrace']).toMatch(/^DrizzleQueryError: Failed query: \[REDACTED\]\n {4}at /);
    expect(events[1]?.attributes?.['exception.message']).toBe('Could not sign in');
    expect(exported[0]?.status.message).toBe('Failed query: [REDACTED]');
  });

  it('redacts before any other span processor reads the span', async () => {
    const seenUrls: unknown[] = [];
    const reader: SpanProcessor = {
      onStart: () => {},
      onEnd: (span) => seenUrls.push(span.attributes['url.full']),
      forceFlush: async () => {},
      shutdown: async () => {},
    };
    const otel = createOtelSDK({ service: { name: 'test-service' }, spanProcessors: [reader] });
    otel.start();

    trace
      .getTracer('test')
      .startSpan('GET', { attributes: { 'url.full': 'https://api.example.com/me/unsubscribe?token=early_secret' } })
      .end();

    expect(seenUrls).toEqual(['https://api.example.com/me/unsubscribe?token=[REDACTED]']);
    await otel.shutdown();
  });

  it('must not export a token via an instrumented outbound request', async () => {
    const server = createServer((_req, res) => res.end('{}'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const exported: ReadableSpan[] = [];
    const otel = createOtelSDK({
      service: { name: 'test-service' },
      traceExporter: collectingExporter(exported),
      instrumentations: [new UndiciInstrumentation()],
    });
    otel.start();

    try {
      await fetch(`http://127.0.0.1:${port}/_matrix/client/v3/rooms/r/send/m.room.message/1?access_token=fetch_secret`);
      await fetch(`http://127.0.0.1:${port}/auth/invoke-token/magic/fetch_path_secret`);
      await otel.shutdown();
    } finally {
      server.close();
    }

    // Positive control: the fetch instrumentation recorded both requests with their full URL.
    const clientUrls = exported.map((span) => span.attributes['url.full']).filter(Boolean);
    expect(clientUrls).toEqual(
      expect.arrayContaining([
        `http://127.0.0.1:${port}/_matrix/client/v3/rooms/r/send/m.room.message/1?access_token=[REDACTED]`,
        `http://127.0.0.1:${port}/auth/invoke-token/magic/[REDACTED]`,
      ]),
    );
    const text = exportedText(exported);
    expect(text).not.toContain('fetch_secret');
    expect(text).not.toContain('fetch_path_secret');
  });
});
