// review:unreviewed

import { nanoid } from 'nanoid';
import pino from 'pino';
import { createOtelSDK } from 'shared/telemetry/otel';
import { plainParams, redactText, secretParamPattern } from 'shared/telemetry/redact';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestLogger } from '#/lib/pino';
import { collectingExporter, defaultHeaders, type ExportedSpan } from '../fixtures';

/** One secret per carrier the app puts in a URL: a token path segment, token and OAuth query keys. */
const secrets = {
  magicPath: `magic_${nanoid(32)}`,
  invitationPath: `invitation_${nanoid(32)}`,
  unsubscribe: `unsub_${nanoid(32)}`,
  oauthCode: `code_${nanoid(32)}`,
  oauthState: `state_${nanoid(32)}`,
};

const unsubscribeUserId = crypto.randomUUID();

const tokenUrls = [
  `/auth/invoke-token/magic/${secrets.magicPath}`,
  // Through the `/api` mount the load balancer preserves in production.
  `/api/auth/invoke-token/invitation/${secrets.invitationPath}`,
  `/notifications/unsubscribe?user=${unsubscribeUserId}&category=digest&token=${secrets.unsubscribe}`,
  `/auth/sso/callback?code=${secrets.oauthCode}&state=${secrets.oauthState}`,
];

const scrubbedUnsubscribeUrl = `http://localhost/notifications/unsubscribe?user=${unsubscribeUserId}&category=digest&token=[REDACTED]`;

const expectNoSecret = (text: string) => {
  for (const secret of Object.values(secrets)) expect(text).not.toContain(secret);
};

/** A request span holds the full URL and a request log line the path: neither may export a token. */
describe('telemetry redaction', () => {
  it('must not export a token via a request span', async () => {
    const exported: ExportedSpan[] = [];
    const otel = createOtelSDK({ service: { name: 'test-api' }, traceExporter: collectingExporter(exported) });
    otel.start();
    const { apiApp } = await import('#/routes');

    for (const url of tokenUrls) await apiApp.request(url, { headers: defaultHeaders });
    await otel.shutdown();

    // Positive control: one server span per request, each carrying the scrubbed URL.
    const urls = exported.map((span) => span.attributes['url.full']).filter(Boolean);
    expect(urls).toHaveLength(tokenUrls.length);
    expect(urls).toEqual(
      expect.arrayContaining([
        'http://localhost/auth/invoke-token/magic/[REDACTED]',
        scrubbedUnsubscribeUrl,
        'http://localhost/auth/sso/callback?code=[REDACTED]&state=[REDACTED]',
      ]),
    );
    expectNoSecret(
      JSON.stringify(exported.map((span) => ({ name: span.name, attributes: span.attributes, events: span.events, status: span.status }))),
    );
  });

  describe('request log lines', () => {
    const lines: string[] = [];
    const originalLevel = requestLogger.level;
    const originalStream = Object.getOwnPropertyDescriptor(requestLogger, pino.symbols.streamSym);

    beforeAll(() => {
      requestLogger.level = 'info';
      Object.assign(requestLogger, { [pino.symbols.streamSym]: { write: (line: string) => lines.push(line) } });
    });

    afterAll(() => {
      requestLogger.level = originalLevel;
      if (originalStream) Object.defineProperty(requestLogger, pino.symbols.streamSym, originalStream);
    });

    it('must not leak a token via the request log line', async () => {
      const { apiApp } = await import('#/routes');

      for (const url of tokenUrls) await apiApp.request(url, { headers: defaultHeaders });

      // Positive control: the request logger wrote one line per request, with the scrubbed path.
      const logged = lines.map((line) => JSON.parse(line) as { url?: string });
      expect(logged.map((line) => line.url)).toEqual(
        expect.arrayContaining(['http://localhost/auth/invoke-token/magic/[REDACTED]', scrubbedUnsubscribeUrl]),
      );
      expect(logged).toHaveLength(tokenUrls.length);
      expectNoSecret(lines.join('\n'));
    });
  });
});

const httpMethods = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** A route author registers nothing: the name of a new parameter decides whether its value must be redacted. */
describe('route parameters that read like a secret', () => {
  it('must not keep the value of a path or query parameter whose name ends like a secret', async () => {
    const { apiApp } = await import('#/routes');
    const { paths = {} } = apiApp.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 'parameters', version: '0' } });
    const canary = `canary${nanoid(16)}`;
    const checked: string[] = [];
    const kept: string[] = [];

    for (const [path, item] of Object.entries(paths)) {
      for (const method of httpMethods) {
        for (const parameter of item[method]?.parameters ?? []) {
          if ('$ref' in parameter || (parameter.in !== 'path' && parameter.in !== 'query')) continue;
          const { name } = parameter;
          if (!secretParamPattern.test(name) || plainParams.includes(name)) continue;
          // The URL a request span and a log line hold, with the canary as this parameter's value.
          const route = path.replace(/\{([^}]+)\}/g, (_match, key: string) => (parameter.in === 'path' && key === name ? canary : 'x'));
          const url = `https://api.example${route}${parameter.in === 'query' ? `?page=2&${name}=${canary}` : ''}`;
          checked.push(name);
          if (redactText(url).includes(canary)) kept.push(`${parameter.in} parameter ${name} of ${method} ${path}`);
        }
      }
    }

    expect(
      kept,
      'list the route in secretPathTemplates or the key in sensitiveQueryKeys, or a plain parameter in plainParams (shared/src/telemetry/redact.ts)',
    ).toEqual([]);
    // Positive control: the sweep found the template's own token routes and callback keys.
    expect(checked).toEqual(expect.arrayContaining(['token', 'code', 'state']));
  });
});
